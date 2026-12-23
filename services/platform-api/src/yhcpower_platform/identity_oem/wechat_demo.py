"""Local WeChat/SMS/payment adapters. No network client or production credentials."""
from ..database import connect as pooled_connect
import asyncio
import io
import json
import re
import secrets
from uuid import UUID

from .account_service import AccountError, hash_password, token_hash, verify_password


class DemoError(ValueError):
    def __init__(self, status=422, code="DEMO_INPUT"):
        self.status, self.code = status, code


class DemoRepository:
    def __init__(self, url):
        self.url = url

    async def call(self, action, body):
        import asyncpg
        connection = None
        try:
            connection = await pooled_connect(self.url, timeout=5)
            result = await connection.fetchval(
                "SELECT wechat_acceptance.action($1,$2::jsonb)", action, json.dumps(body), timeout=10
            )
            return json.loads(result) if isinstance(result, str) else result
        except asyncpg.RaiseError as error:
            code = str(error).splitlines()[0]
            status = {"DEMO_INPUT":422, "DEMO_NOT_FOUND":404, "DEMO_SESSION":401,
                      "DEMO_CONFLICT":409, "DEMO_THROTTLED":429,
                      "DEMO_REFERRAL_INVALID":422}.get(code)
            raise DemoError(status or 503, code if status else "DEMO_UNAVAILABLE") from None
        except Exception:
            raise DemoError(503, "DEMO_UNAVAILABLE") from None
        finally:
            if connection is not None:
                await connection.close()


def matching(value, pattern):
    if not isinstance(value, str) or not re.fullmatch(pattern, value):
        raise DemoError()
    return value


def qr(text):
    import qrcode
    from qrcode.image.svg import SvgPathImage

    output = io.BytesIO()
    qrcode.make(text, image_factory=SvgPathImage, border=4).save(output)
    # PNG/SVG is sent as a same-document data URL; this value is generated, never uploaded.
    import base64
    return "data:image/svg+xml;base64," + base64.b64encode(output.getvalue()).decode("ascii")


class WechatDemo:
    def __init__(self, repository, accounts, origin):
        self.repository, self.accounts, self.origin = repository, accounts, origin

    async def start(self):
        challenge_id, proof = secrets.token_hex(16), secrets.token_urlsafe(32)
        result = await self.repository.call("start", {"id":challenge_id, "proof":token_hash(proof)})
        path = "/api/v2/account/wechat-demo/mobile/"+challenge_id
        return {**result, "challengeId":challenge_id, "proof":proof, "scanPath":path,
                "qrImage":qr(self.origin+path)}

    async def desktop(self, action, body):
        remember = body.get("remember", False)
        if type(remember) is not bool:
            raise DemoError()
        token = secrets.token_urlsafe(32)
        result = await self.repository.call(action, {
            "id":matching(body.get("challengeId"),r"[a-f0-9]{32}"),
            "proof":token_hash(matching(body.get("proof"),r"[A-Za-z0-9_-]{43}")),
            "tokenHash":token_hash(token),
            "remember":remember,
        })
        return {**result, "token":token} if action=="poll" and result["state"]=="confirmed" else result

    async def invite(self, kind, invite_token, identity=None):
        data = {"inviteToken": matching(invite_token,r"[a-f0-9]{32}")}
        if kind == "invite-follow":
            data["identity"] = matching(identity,r"demo-[a-z0-9-]{12,96}")
        return await self.repository.call(kind,data)

    async def mobile(self, body):
        kind = body.get("action")
        if kind not in ("scan","sms","fixture","confirm"):
            raise DemoError()
        challenge_id = matching(body.get("challengeId"),r"[a-f0-9]{32}")
        data = {"id":challenge_id, "identity":matching(body.get("identity"),r"(?:test-|demo-)[a-z0-9-]{12,96}")}
        if kind in ("fixture","confirm"):
            password = secrets.token_urlsafe(24)
            data.update(loginName="wx-demo-"+secrets.token_hex(10),
                        passwordHash=await asyncio.to_thread(hash_password,password))
        if kind=="sms":
            code = str(secrets.randbelow(1000000)).zfill(6)
            data.update(phone=matching(body.get("phone"),r"1990000[0-9]{4}"),smsHash=token_hash(challenge_id+code))
        if kind=="confirm":
            # Signing in through the mini program does not require following the official account.
            data["followed"] = True
            phone, code = body.get("phone"), body.get("code")
            if phone is not None or code is not None:
                data.update(phone=matching(phone,r"1990000[0-9]{4}"),
                            smsHash=token_hash(challenge_id+matching(code,r"[0-9]{6}")))
            display = body.get("displayName","合成微信用户")
            if not isinstance(display,str) or not 1<=len(display.strip())<=60:
                raise DemoError()
            data["displayName"]="〔合成〕"+display.strip()
            name, old_password = body.get("loginName"), body.get("password")
            if name is not None or old_password is not None:
                name = matching(name,r"wx-demo-[a-f0-9]{20}")
                if not isinstance(old_password,str) or not 12<=len(old_password)<=128:
                    raise DemoError()
                record = await self.accounts.repository.credentials(name)
                # Existing service verifies the same password hash; this does not create a second session.
                valid = await asyncio.to_thread(verify_password,old_password,
                                                record.get("passwordHash") if record else self.accounts.dummy_hash)
                if not record or not valid or record["status"]!="ACTIVE":
                    raise DemoError(401,"DEMO_SESSION")
                data["oldOwner"] = record["userId"]
        result = await self.repository.call(kind,data)
        if result.get("state") == "invalidCode":
            raise DemoError(422,"DEMO_CODE")
        if result.get("state") in ("used","expired"):
            raise DemoError(409,"DEMO_EXPIRED")
        if kind=="sms":
            return {**result,"code":code}
        if kind=="fixture":
            return {**result,"loginName":data["loginName"],"password":password}
        return result

    async def commerce(self, action, owner, body):
        data = {"owner":owner}
        if action=="order":
            sku=body.get("sku")
            if sku not in ("PERSONAL","TEAM","POINTS","TEAM_POINTS"):
                raise DemoError()
            data["sku"]=sku
        if action=="settle":
            order=matching(body.get("orderId"),r"[0-9a-f-]{36}")
            try:
                if str(UUID(order))!=order:
                    raise ValueError()
            except ValueError:
                raise DemoError() from None
            amount=body.get("amountFen")
            if type(amount) is not int or not 0<amount<=10000000 or body.get("transactionId")!="MOCK-"+order:
                raise DemoError()
            data.update(orderId=order,amountFen=amount,transactionId="MOCK-"+order)
        result = await self.repository.call(action,data)
        if action=="overview" and result and result.get("referrals"):
            referral = result["referrals"]
            token = referral.pop("code")
            referral["inviteUrl"] = self.origin+"/api/v2/account/wechat-demo/invite/"+token
        if action=="order":
            result["qrImage"]=qr("yhcpower-local-simulated-payment:"+result["id"])
        return result
