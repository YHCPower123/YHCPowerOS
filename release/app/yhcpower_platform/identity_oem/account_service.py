"""Trusted account identity for private product sync only, no commercial/OEM grants."""
import asyncio
from collections import OrderedDict
import hashlib
import secrets
import time

from pydantic import ValidationError
from .account_models import LoginRequest, ActivationRequest, ProvisionRequest, AccountListQuery


class AccountError(ValueError):
    def __init__(self, code, status=401):
        super().__init__(code)
        self.code, self.status = code, status


def token_hash(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def hash_password(password):
    salt = secrets.token_bytes(16)
    value = hashlib.scrypt(password.encode("utf-8"),salt=salt,n=16384,r=8,p=1,maxmem=64*1024*1024,dklen=64)
    return "scrypt:16384:8:1:" + salt.hex() + ":" + value.hex()


def verify_password(password, encoded):
    try:
        algorithm,n,r,p,salt,expected = encoded.split(":")
        if (algorithm,n,r,p) != ("scrypt","16384","8","1") or len(salt)!=32 or len(expected)!=128:
            return False
        value = hashlib.scrypt(password.encode("utf-8"),salt=bytes.fromhex(salt),n=16384,r=8,p=1,maxmem=64*1024*1024,dklen=64)
        return secrets.compare_digest(value,bytes.fromhex(expected))
    except (ValueError,TypeError,AttributeError):
        return False


class AccountService:
    def __init__(self, repository):
        self.repository = repository
        self.dummy_hash = hash_password("dummy-not-a-user-password")
        self.attempts = OrderedDict()
        # Called with the user after each successful sign-in check; must not fail.
        self.on_use = None

    def throttle(self, key, limit=20):
        now = time.monotonic()
        values = [stamp for stamp in self.attempts.pop(key,[]) if now-stamp<60]
        if len(values)>=limit:
            self.attempts[key]=values
            raise AccountError("ACCOUNT_LOGIN_THROTTLED",429)
        self.attempts[key]=[*values,now]
        while len(self.attempts)>1024:
            self.attempts.popitem(last=False)

    async def provision(self, name, display):
        body = ProvisionRequest(loginName=name,displayName=display)
        token = secrets.token_urlsafe(32)
        result = await self.repository.provision(body.loginName,body.displayName,token_hash(token))
        return {"user":result,"activationToken":token}

    async def list_public(self, **filters):
        try:
            query = AccountListQuery.model_validate(filters)
        except ValidationError:
            raise AccountError("ACCOUNT_INPUT_INVALID", 422) from None
        result = await self.repository.public_accounts(query.model_dump(mode="json"))
        # Explicit public projection. Session expiry is not an account expiry;
        # brand is display classification only, not an OEM entitlement.
        return {"items": [{"userId": row["userId"], "loginName": row["loginName"],
                            "displayName": row["displayName"], "status": row["status"],
                            "brand": "源和储", "expiresAt": None,
                            "registeredAt": row.get("registeredAt"), "phone": row.get("phone")}
                           for row in result["items"]], "total": result["total"]}

    async def activate(self, name, token, password):
        body = ActivationRequest(loginName=name,activationToken=token,password=password)
        password_hash = await asyncio.to_thread(hash_password,body.password.get_secret_value())
        return await self.repository.activate(body.loginName,token_hash(body.activationToken.get_secret_value()),password_hash)

    async def login(self, name, password):
        body = LoginRequest(loginName=name,password=password)
        record = await self.repository.credentials(body.loginName)
        valid = await asyncio.to_thread(verify_password,body.password.get_secret_value(),
                                        record["passwordHash"] if record and record.get("passwordHash") else self.dummy_hash)
        if not record or not valid or record["status"]!="ACTIVE":
            raise AccountError("ACCOUNT_CREDENTIAL_INVALID")
        token = secrets.token_urlsafe(32)
        user = await self.repository.create_session(record["userId"],token_hash(token),record["passwordHash"])
        return {"user":user,"token":token}

    async def authenticate_token(self, token):
        if not isinstance(token,str) or len(token)!=43:
            raise AccountError("ACCOUNT_SESSION_REQUIRED")
        result = await self.repository.session(token_hash(token))
        if not result:
            raise AccountError("ACCOUNT_SESSION_REQUIRED")
        if self.on_use is not None:
            await self.on_use(result["userId"])
        return result

    @staticmethod
    def bearer_token(request):
        # Exact bearer transport. A verified Acceptance subject is not a real account.
        if request.cookies.get("__Host-yhcpower-session") or getattr(request.state,"acceptance_verified",None):
            raise AccountError("ACCOUNT_SESSION_REQUIRED")
        authorization=request.headers.get("authorization","")
        if sum(key.lower()==b'authorization' for key,_ in request.scope['headers'])!=1:
            raise AccountError("ACCOUNT_SESSION_REQUIRED")
        if not authorization.startswith("Bearer ") or authorization.count(" ")!=1:
            raise AccountError("ACCOUNT_SESSION_REQUIRED")
        return authorization[7:]

    async def authenticate(self, request):
        user=await self.authenticate_token(self.bearer_token(request))
        request.state.product_account=user
        return user

    async def rename_token(self, token, display_name):
        if not isinstance(token,str) or len(token)!=43:
            raise AccountError("ACCOUNT_SESSION_REQUIRED")
        user = await self.repository.rename(token_hash(token), display_name)
        if user is None:
            raise AccountError("ACCOUNT_SESSION_REQUIRED")
        return user

    async def rename(self, request, display_name):
        return await self.rename_token(self.bearer_token(request), display_name)

    async def logout(self, token):
        await self.repository.logout(token_hash(token))

    async def mini_web_session(self, identity, verified_token=None):
        token = secrets.token_urlsafe(32)
        verified_digest = token_hash(verified_token) if verified_token else None
        user = await self.repository.create_wechat_session(identity, token_hash(token), verified_digest)
        return token if user is not None else None


    async def mini_phone_owner(self, identity):
        owner = await self.repository.resolve_wechat_identity(identity)
        if not owner:
            raise AccountError("MINI_PHONE_LINK_REQUIRED", 409)
        return owner

    async def record_mini_phone(self, owner, phone):
        if not await self.repository.record_verified_phone(owner, phone):
            raise AccountError("MINI_PHONE_CONFLICT", 409)


class UnavailableAccountService:
    def throttle(self,*args):
        raise AccountError("ACCOUNT_STORAGE_UNAVAILABLE",503)

    async def authenticate(self,*args,**kwargs):
        raise AccountError("ACCOUNT_STORAGE_UNAVAILABLE",503)

    __getattr__ = lambda self,name:self.authenticate
