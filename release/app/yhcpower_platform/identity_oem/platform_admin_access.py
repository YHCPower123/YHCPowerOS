"""Private Admin sessions for the owner (WeChat or password) and the staff that person has added."""
import asyncio
from dataclasses import dataclass, field
from datetime import datetime
import math
import re
import secrets
import time
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request, Response

from ..acceptance.policy import COUNTRIES
from ..admin_staff.policy import Person
from ..admin_staff.repository import StaffError
from ..admin_staff.routes import admit
from ..catalog_access import FEATURES, LOAD_FEATURE_CODE, PRODUCT_FEATURE_CODE, WEATHER_FEATURE_CODE
from ..request_guard import request_address
from .account_service import AccountError, token_hash
from .admin_password import PASSWORD_TOKEN, Change, SetUp, SignIn
from .wechat_demo import DemoError

PREFIX = "/api/v2/admin-access"
CLIENT = "platform-admin"
MODE = "PLATFORM_ADMIN"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")


@dataclass
class AdminScan:
    proof: dict[str, str]
    expires: float
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    issued_hash: str | None = None


class PlatformAdminAccess:
    def __init__(self, accounts, official, environment, origin, *, separate_mobile=False, staff=None, password=None):
        self.accounts = accounts
        self.official = official
        self.environment = environment
        self.origin = origin
        self.separate_mobile = separate_mobile
        self.staff = staff
        self.password = password
        self.host = urlsplit(origin).netloc
        self.cookie = f"__Host-yhcpower-admin-{environment}"
        self.scan_cookie = f"__Host-yhcpower-admin-scan-{environment}"
        self.scans: dict[str, AdminScan] = {}
        self.scan_slots = asyncio.Lock()

    def claims(self, request):
        return CLIENT in request.headers.getlist("x-yhcpower-client-id") or self.cookie in request.cookies

    def require_origin(self, request, *, write=False):
        origins = request.headers.getlist("origin")
        if (request.headers.getlist("host") != [self.host]
                or (write and origins != [self.origin])
                or (origins and origins != [self.origin])):
            raise HTTPException(403, "ADMIN_ORIGIN_REJECTED")

    def require_client(self, request):
        if request.headers.getlist("x-yhcpower-client-id") != [CLIENT] or "authorization" in request.headers:
            raise HTTPException(401, "ADMIN_SESSION_REQUIRED")

    @staticmethod
    def read_cookie(request, name):
        cookies = ";".join(request.headers.getlist("cookie"))
        value = request.cookies.get(name, "")
        if len(re.findall(r"(?:^|;\s*)" + re.escape(name) + "=", cookies)) == 1 and TOKEN.fullmatch(value):
            return value
        return None

    def session_reference(self, token):
        identity = self.official.admin_identity
        owner = f"{identity.app_id}:{identity.open_id}" if identity else "none"
        digest = token_hash(f"platform-admin-session:{self.environment}:{owner}:{token}")
        if self.separate_mobile:
            return "admin-v1:" + digest
        return digest

    def session_hash(self, token):
        reference = self.session_reference(token)
        if reference.startswith("admin-v1:"):
            return token_hash("stage-admin-store:" + reference)
        return reference

    def csrf(self, token):
        return token_hash(f"platform-admin-csrf:{self.environment}:{token}")

    def view(self, user, token):
        return {"mode": MODE, "environment": self.environment, "clientId": CLIENT,
                "userId": user["userId"], "displayName": user["displayName"],
                "csrfToken": self.csrf(token), "expiresAt": user["expiresAt"]}

    async def find_user(self, token):
        if self.password and token.startswith(PASSWORD_TOKEN) and (user := await self.password.session(token)):
            return {**user, "person": Person(user["userId"], user["displayName"], owner=True)}
        if getattr(self.official, "admin_mini", False) is True:
            user = await self.call(self.official.repository.call, "mini-admin-session", {"proof": self.session_hash(token)})
        else:
            user = await self.call(self.official.repository.desktop_session, self.session_reference(token), None)
        if not user:
            return None
        if self.official.is_admin_identity(user["wechatAppId"], user["wechatOpenId"]):
            return {**user, "person": Person(str(user["userId"]), user["displayName"], owner=True)}
        # Read again for every request, so removing someone takes effect at once.
        person = await self.call(self.staff.person, user["userId"]) if self.staff else None
        return {**user, "displayName": person.name, "person": person} if person else None

    async def authenticate(self, request):
        cached = getattr(request.state, "platform_admin", None)
        if cached is not None:
            return cached
        write = request.method not in SAFE_METHODS
        self.require_origin(request, write=write)
        self.require_client(request)
        token = self.read_cookie(request, self.cookie)
        user = await self.find_user(token) if token else None
        if user is None:
            raise HTTPException(401, "ADMIN_SESSION_REQUIRED")
        actor = request.headers.getlist("x-yhcpower-actor-id")
        if actor and actor != [user["userId"]]:
            raise HTTPException(403, "AUDIT_ACTOR_MISMATCH")
        csrf = request.headers.getlist("x-csrf-token")
        if write and (actor != [user["userId"]] or len(csrf) != 1 or not csrf[0].isascii()
                      or not secrets.compare_digest(csrf[0], self.csrf(token))):
            raise HTTPException(403, "ADMIN_CSRF_REJECTED")
        admit(request, user["person"])
        request.state.platform_admin = (user, token)
        return user, token

    async def __call__(self, request):
        user, _ = await self.authenticate(request)
        return {"trustKind": "TRUSTED_ADAPTER", "provenanceRef": f"platform-admin:{self.environment}",
                "platformAdministrator": True,
                "subject": {"user": {"contractVersion": "1.0.0", "userId": user["userId"]}},
                "edition": {"defaultCountry": "CN"},
                "grants": [{"grantRef": "platform-admin", "countryCodes": list(COUNTRIES),
                            "featureCodes": [*sorted(set(FEATURES.values())), WEATHER_FEATURE_CODE,
                                             LOAD_FEATURE_CODE, PRODUCT_FEATURE_CODE],
                            "operations": ["READ", "MAINTAIN"],
                            "scope": {"scopeType": "GLOBAL", "ownerOemId": None}}]}

    @staticmethod
    async def call(operation, *args, **kwargs):
        try:
            return await operation(*args, **kwargs)
        except (AccountError, DemoError, StaffError) as error:
            raise HTTPException(error.status, error.code) from None

    async def entry(self, request):
        self.require_origin(request)
        options = await self.password.options() if self.password else {"password": False, "setup": False}
        return {"mode": MODE, "environment": self.environment, "origin": self.origin, "clientId": CLIENT,
                "signIn": {"wechat": await asyncio.to_thread(self.official.admin_ready), **options}}

    @staticmethod
    def cookie_options():
        return {"path": "/", "secure": True, "httponly": True, "samesite": "strict"}

    def scan_key(self, request):
        self.require_origin(request, write=True)
        self.require_client(request)
        value = self.read_cookie(request, self.scan_cookie)
        return token_hash(value) if value else None

    async def cancel_scan(self, key):
        scan = self.scans.get(key)
        if scan is not None:
            async with scan.lock:
                if self.scans.pop(key, None) is scan:
                    if scan.issued_hash is not None:
                        await self.call(self.accounts.repository.logout, scan.issued_hash)
                    else:
                        await self.call(self.official.desktop, "cancel", scan.proof, session_digest=self.session_hash)

    async def log_sign_in(self, person):
        if self.staff:
            try:
                await self.staff.record("LOGIN", person, "后台", "登录", "", True)
            except StaffError:
                pass  # A missing log line must not keep anyone out.

    async def signed_in(self, token, response):
        user = await self.find_user(token)
        if user is None:
            raise HTTPException(503, "ADMIN_PASSWORD_STORAGE_UNAVAILABLE")
        await self.log_sign_in(user["person"])
        response.set_cookie(self.cookie, token, **self.cookie_options())
        response.headers["Cache-Control"] = "no-store"
        return self.view(user, token)

    def password_routes(self, router):
        def before_sign_in(request):
            self.require_origin(request, write=True)
            self.require_client(request)
            return request_address(request)

        @router.post("/password")
        async def sign_in(request: Request, response: Response, body: SignIn):
            return await self.signed_in(await self.password.sign_in(body.password, before_sign_in(request)), response)

        @router.post("/setup")
        async def set_up(request: Request, response: Response, body: SetUp):
            return await self.signed_in(await self.password.set_up(body.code, body.password, before_sign_in(request)), response)

        @router.put("/password", status_code=204)
        async def change(request: Request, body: Change):
            user, _ = await self.authenticate(request)
            if not user["person"].owner:
                raise HTTPException(403, "ADMIN_OWNER_REQUIRED")
            await self.password.change(body, user["userId"], user["displayName"], request_address(request))

    def router(self):
        router = APIRouter(prefix=PREFIX)
        if self.password:
            self.password_routes(router)

        @router.post("/wechat/start")
        async def start(request: Request, response: Response):
            key = self.scan_key(request)
            try:
                self.accounts.throttle("platform-admin:" + request_address(request))
            except AccountError as error:
                raise HTTPException(error.status, error.code) from None
            await self.cancel_scan(key)
            async with self.scan_slots:
                now = time.monotonic()
                self.scans = {key: scan for key, scan in self.scans.items() if scan.expires > now}
                if len(self.scans) >= 64:
                    raise HTTPException(429, "ADMIN_SCAN_LIMIT")
                challenge = await self.call(self.official.start, admin=True, separate_mobile=self.separate_mobile)
                remaining = datetime.fromisoformat(challenge["expiresAt"]).timestamp() - time.time()
                if remaining <= 0:
                    raise HTTPException(503, "ADMIN_SCAN_EXPIRED")
                nonce = secrets.token_urlsafe(32)
                self.scans[token_hash(nonce)] = AdminScan(
                    {name: challenge[name] for name in ("challengeId", "proof")}, time.monotonic() + remaining)
            response.set_cookie(self.scan_cookie, nonce, max_age=math.ceil(remaining), **self.cookie_options())
            response.headers["Cache-Control"] = "no-store"
            result = {"qrImage": challenge["qrImage"], "expiresAt": challenge["expiresAt"]}
            if challenge.get("mode") == "mini-program":
                result["mode"] = "mini-program"
            return result

        @router.post("/wechat/poll")
        async def poll(request: Request, response: Response):
            key = self.scan_key(request)
            response.headers["Cache-Control"] = "no-store"
            scan = self.scans.get(key)
            if scan is None:
                return {"state": "expired"}
            async with scan.lock:
                if self.scans.get(key) is not scan or scan.issued_hash or scan.expires <= time.monotonic():
                    return {"state": "expired"}
                result = await self.call(self.official.desktop, "poll", scan.proof, session_digest=self.session_hash)
                state = result["state"]
                if state in ("waiting", "scanned"):
                    return {"state": state}
                response.delete_cookie(self.scan_cookie, **self.cookie_options())
                if state != "confirmed":
                    self.scans.pop(key, None)
                    return {"state": "expired"}
                token = result["token"]
                user = await self.find_user(token)
                if user is None:
                    self.scans.pop(key, None)
                    await self.call(self.accounts.repository.logout, self.session_hash(token))
                    raise HTTPException(403, "ADMIN_WECHAT_IDENTITY_DENIED")
                await self.log_sign_in(user["person"])
                scan.issued_hash = self.session_hash(token)
                response.set_cookie(self.cookie, token, **self.cookie_options())
                return {"state": "confirmed", "session": self.view(user, token)}

        @router.post("/wechat/cancel", status_code=204)
        async def cancel(request: Request):
            await self.cancel_scan(self.scan_key(request))
            response = Response(status_code=204, headers={"Cache-Control": "no-store"})
            response.delete_cookie(self.scan_cookie, **self.cookie_options())
            return response

        @router.get("/session")
        async def current(request: Request, response: Response):
            user, token = await self.authenticate(request)
            response.headers["Cache-Control"] = "no-store"
            return self.view(user, token)

        @router.delete("/session", status_code=204)
        async def logout(request: Request):
            _, token = await self.authenticate(request)
            if not (self.password and token.startswith(PASSWORD_TOKEN) and await self.password.close_session(token)):
                await self.call(self.accounts.repository.logout, self.session_hash(token))
            response = Response(status_code=204, headers={"Cache-Control": "no-store"})
            response.delete_cookie(self.cookie, **self.cookie_options())
            return response

        return router
