"""WeChat sign-in for products and the admin site, by mini program or by the earlier official account."""

from ..database import connect as pooled_connect
import asyncio
import base64
import json
import logging
import re
import secrets
from uuid import UUID

from ..site_identity import MINI_APP, ORIGIN, PROFILE_URL
from .account_service import hash_password, token_hash
from .aliyun_sms import AliyunSms, SmsError
from .login_link import link_qr, prefix as link_prefix
from .wechat_demo import DemoError, matching, qr
from .wechat_identity import MINI_INVITE, WechatIdentity, WechatIdentityClient, WechatIdentityError

PREFIX = "/auth/wechat"
ADMIN_PREFIX = "/admin" + PREFIX
CHALLENGE = r"[a-f0-9]{32}"
PROOF = r"[A-Za-z0-9_-]{43}"
FOLLOW_ACTIONS = frozenset({
    "follow-message-begin", "follow-message-check", "follow-message-claim", "message-scan",
    "message-exchange", "message-identity", "message-status", "message-confirm", "confirm-followed",
    "phone-send", "phone-verify", "phone-bind",
})
logger = logging.getLogger(__name__)


class StagingWechatLoginRepository:
    def __init__(self, database_url):
        self.database_url = database_url

    async def desktop_session(self, current_hash, replacement_hash):
        import asyncpg

        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5)
            value = await connection.fetchval(
                "SELECT public.staging_wechat_desktop_session($1, $2)",
                current_hash, replacement_hash, timeout=10,
            )
            return json.loads(value) if value is not None else None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise DemoError(503, "ACCOUNT_STORAGE_UNAVAILABLE") from None
        finally:
            if connection is not None:
                await connection.close()

    async def call(self, action, body):
        import asyncpg

        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5)
            query = ("SELECT public.staging_wechat_follow_action($1, $2::jsonb)" if action in FOLLOW_ACTIONS
                     else "SELECT public.staging_wechat_login_action($1, $2::jsonb)")
            if action == "mini-invite-register":
                query = "SELECT public.product_mini_invited_register($1, $2::jsonb)"
            elif action == "mini-start" and "organization" in body:
                query = "SELECT public.product_mini_start_from($1, $2::jsonb)"
            elif action.startswith("mini-admin-"):
                query = "SELECT public.product_mini_admin($1, $2::jsonb)"
            elif action.startswith("message-"):
                action, query = action.removeprefix("message-"), "SELECT public.user_message_member($1, $2::jsonb)"
            elif action.startswith("mini-"):
                query = "SELECT public.product_mini_entry($1, $2::jsonb)"
            result = await connection.fetchval(query, action, json.dumps(body), timeout=10)
            return json.loads(result)
        except asyncpg.RaiseError as error:
            status = {
                "MINI_FOLLOW_REQUIRED": 409, "WECHAT_LOGIN_INPUT": 422, "WECHAT_LOGIN_SESSION": 401, "WECHAT_IDENTITY_CONFLICT": 409,
                "WECHAT_LOGIN_THROTTLED": 429, "ACCOUNT_SESSION_REQUIRED": 401,
                "WECHAT_LOGIN_SMS_EXPIRED": 409,
            }.get(error.message)
            raise DemoError(status or 503, error.message if status else "WECHAT_LOGIN_UNAVAILABLE") from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise DemoError(503, "WECHAT_LOGIN_UNAVAILABLE") from None
        finally:
            if connection is not None:
                await connection.close()

    async def invite_valid(self, code):
        import asyncpg

        try:
            connection = await pooled_connect(self.database_url, timeout=5)
            try:
                return await connection.fetchval(
                    """SELECT EXISTS(SELECT 1 FROM public.product_referral_invite
                       WHERE code=$1 AND public.product_phone_verified(referrer_id))""", code, timeout=10)
            finally:
                await connection.close()
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise DemoError(503, "WECHAT_LOGIN_UNAVAILABLE") from None

    async def attach_invite(self, challenge_id, code):
        import asyncpg

        try:
            connection = await pooled_connect(self.database_url, timeout=5)
            try:
                return await connection.fetchval(
                    """INSERT INTO public.product_invited_registration(challenge_id,referrer_id)
                       SELECT $1,referrer_id FROM public.product_referral_invite
                       WHERE code=$2 AND public.product_phone_verified(referrer_id)
                       RETURNING challenge_id""",
                    challenge_id, code, timeout=10,
                )
            finally:
                await connection.close()
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise DemoError(503, "WECHAT_LOGIN_UNAVAILABLE") from None


# Separate QR purpose without changing the existing public OAuth callback.
ADMIN_CHALLENGE_PREFIX = "ad3c15a0"


def invite_scene(code):
    return "i." + base64.urlsafe_b64encode(code.bytes).decode("ascii").rstrip("=")


def invite_code(scene):
    return UUID(bytes=base64.urlsafe_b64decode(matching(scene, MINI_INVITE)[2:] + "=="))


class StagingWechatLogin:
    def __init__(self, repository, identity=None, sms=None, *, origin=ORIGIN, admin_identity=None, mini_product=False, link_codes=False,
                 mini_release=False):
        self.repository = repository
        self.origin = origin
        self.identity = identity or WechatIdentityClient.from_staging_credentials()
        self.sms = sms or AliyunSms()
        self._follow_checks = {}
        self._drawn = {}  # One login code each for the site and the admin, drawn ahead. Used once.
        self._drawing = {}
        self.admin_identity = admin_identity
        self.admin_staff = None  # Set by the application: who else may sign in to the admin site.
        if mini_product and not mini_release and origin != ORIGIN:
            raise ValueError("Trial mini-program origin mismatch")
        self.mini_product = mini_product
        self.mini_release = mini_release
        # The admin keeps mini program codes, so its owner can always come in and switch back.
        self.link_codes = link_codes and mini_product and mini_release
        # Without an owner in WeChat the scan is for the staff, who are known by the mini program.
        self.admin_mini = admin_identity.app_id == MINI_APP if admin_identity else mini_product
        if self.admin_mini and not mini_product:
            raise ValueError("A mini-program administrator requires the mini-program sign-in")

    async def desktop_session(self, token, replacement):
        if self.mini_product:
            # No old product session or service-account identity is accepted in the new entry.
            result = await self.repository.call("mini-session", {
                "proof":token_hash(token), "next":token_hash(replacement) if replacement else None})
            return result or None
        return await self.repository.desktop_session(token_hash(token), token_hash(replacement) if replacement else None)

    def is_admin_identity(self, app_id, open_id):
        return (self.admin_identity is not None and self.admin_identity.app_id == app_id
                and isinstance(open_id, str) and open_id.isascii()
                and secrets.compare_digest(self.admin_identity.open_id, open_id))

    def admin_ready(self):
        """Whether a scan can lead into the admin: someone may use it and WeChat is set up."""
        if self.admin_identity is None and not (self.admin_mini and self.admin_staff):
            return False
        return self.identity.configured("mini-program" if self.admin_mini else "official-account")

    async def may_open_admin(self, identity):
        return (self.is_admin_identity(identity.app_id,identity.open_id)
                or self.admin_staff is not None and await self.admin_staff(identity.app_id,identity.open_id))

    async def start(self, *, admin=False, separate_mobile=False, web=False, organization=None):
        """`organization`: the OEM organization whose client asks. A new account then belongs to that OEM user."""
        if admin and self.admin_identity is None and not (self.admin_mini and self.admin_staff):
            raise DemoError(404, "WECHAT_LOGIN_UNAVAILABLE")
        linked = self.link_codes and not admin
        challenge_id, image = (None if linked else self._drawn.pop(admin, None)) or (self._new_challenge_id(admin), None)
        if linked:
            image = link_qr(link_prefix(self.origin) + challenge_id)
        proof = secrets.token_urlsafe(32)
        if self.admin_mini if admin else self.mini_product:
            prefix = "mini-admin-" if admin else "mini-"
            body = {"id":challenge_id, "proof":token_hash(proof), "web":web}
            if organization is not None and not admin:
                body["organization"] = str(organization)
            result = await self.repository.call(prefix+"start",body)
            try:
                image = image or await asyncio.to_thread(self.identity.mini_login_qr,challenge_id)
            except WechatIdentityError:
                await self.repository.call(prefix+"cancel",body)
                raise DemoError(503,"MINI_LOGIN_UNAVAILABLE") from None
            if not linked:
                self._draw_ahead(admin)
            return {**result, "mode":"mini-program", "challengeId":challenge_id, "proof":proof,
                    "scanPath":"pages/workspace/index", "qrImage":image}
        result = await self.repository.call("start", {"id": challenge_id, "proof": token_hash(proof)})
        prefix = ADMIN_PREFIX if admin and separate_mobile else PREFIX
        path = f"{prefix}/scan/{challenge_id}"
        return {**result, "mode": "official-account", "challengeId": challenge_id,
                "proof": proof, "scanPath": path, "qrImage": qr(self.origin + path)}

    def _new_challenge_id(self, admin):
        challenge_id = secrets.token_hex(16)
        return ADMIN_CHALLENGE_PREFIX + challenge_id[len(ADMIN_CHALLENGE_PREFIX):] if admin else self.product_challenge_id(challenge_id)

    def _draw_ahead(self, admin):
        """WeChat takes up to a second to draw a code, so the next visitor's is asked for now.

        It holds only a random number, which means nothing until a sign-in starts with it, and it does not expire.
        """
        if admin in self._drawing or admin in self._drawn:
            return

        async def draw():
            challenge_id = self._new_challenge_id(admin)
            try:
                self._drawn[admin] = challenge_id, await asyncio.to_thread(self.identity.mini_login_qr, challenge_id)
            except WechatIdentityError:
                pass  # The next visitor's code is then drawn on request.
            finally:
                del self._drawing[admin]

        self._drawing[admin] = asyncio.create_task(draw())

    async def web_start(self):
        return await self.start(web=True)

    async def mini_action(self, action, identity, scene=None, nickname=None, *, invite=None):
        if (not self.mini_product or identity.app_id!=MINI_APP
                or action not in ("identify","confirm","register","register-self")):
            raise DemoError(403,"MINI_LOGIN_REJECTED")
        body={"appId":identity.app_id, "openId":identity.open_id}
        if action!="register-self":
            body["id"]=scene
            if matching(scene,CHALLENGE).startswith(ADMIN_CHALLENGE_PREFIX):
                if (not self.admin_mini or action not in ("identify","confirm")
                        or not await self.may_open_admin(identity)):
                    raise DemoError(403,"MINI_LOGIN_REJECTED")
                return {**await self.repository.call("mini-admin-"+action,body), "target":"admin"}
        if action in ("register","register-self"):
            if nickname is not None:body["displayName"]=nickname.strip()
            body.update(loginName="wx-mini-"+secrets.token_hex(10),
                        passwordHash=await asyncio.to_thread(hash_password,secrets.token_urlsafe(32)))
        if invite is not None and action=="register-self":
            return await self.repository.call("mini-invite-register",{**body,"invite":str(invite_code(invite))})
        return await self.repository.call("mini-"+action,body)

    async def mini_owner(self,who):
        if not self.mini_product or who.app_id!=MINI_APP:
            raise DemoError(403,"MINI_LOGIN_REJECTED")
        result=await self.repository.call("mini-owner",{"appId":who.app_id,"openId":who.open_id})
        return UUID(result["userId"])

    async def mini_alarm_allowed(self,who):
        if not self.mini_product or who.app_id!=MINI_APP:
            return False
        data=await self.repository.call("mini-destination",{"appId":who.app_id,"openId":who.open_id})
        from .mini_notifications import selected_channel
        return selected_channel(data.get("channels"),"alarm")=="mini"

    async def mini_web_session(self,who):
        if not self.mini_product or who.app_id!=MINI_APP:
            raise DemoError(403,"MINI_LOGIN_REJECTED")
        token=secrets.token_urlsafe(32)
        result=await self.repository.call("mini-web",{"appId":who.app_id,"openId":who.open_id,
                                                      "tokenHash":token_hash(token)})
        return token if result.get("userId") else None

    async def link_image(self, challenge_id):
        """The mini program code of a sign-in, for a phone on which WeChat showed the page instead of the mini program."""
        if not self.mini_product or matching(challenge_id, CHALLENGE).startswith(ADMIN_CHALLENGE_PREFIX):
            raise DemoError(404, "WECHAT_LOGIN_INPUT")
        try:
            return await asyncio.to_thread(self.identity.mini_login_qr, challenge_id)
        except WechatIdentityError:
            raise DemoError(503, "MINI_LOGIN_UNAVAILABLE") from None

    async def invite_image(self, code):
        """The mini-program code shown by a promotion link."""
        if not await self.repository.invite_valid(code):
            raise DemoError(404, "PROMOTION_LINK_INVALID")
        try:
            return await asyncio.to_thread(self.identity.mini_invite_qr, invite_scene(code))
        except WechatIdentityError:
            raise DemoError(503, "WECHAT_LOGIN_UNAVAILABLE") from None

    async def invite_start(self, code):
        session = await self.start()
        if not await self.repository.attach_invite(session["challengeId"], code):
            raise DemoError(404, "PROMOTION_LINK_INVALID")
        return session["scanPath"]

    @staticmethod
    def product_challenge_id(value):
        return "0" + value[1:] if value.startswith(ADMIN_CHALLENGE_PREFIX) else value

    async def desktop(self, action, body, *, session_digest=None):
        remember = body.get("remember", False)
        if type(remember) is not bool:
            raise DemoError()
        token = secrets.token_urlsafe(32)
        challenge_id = matching(body.get("challengeId"), CHALLENGE)
        if challenge_id.startswith(ADMIN_CHALLENGE_PREFIX) != (session_digest is not None):
            raise DemoError(403, "WECHAT_LOGIN_SESSION")
        proof = token_hash(matching(body.get("proof"), PROOF))
        mini = self.mini_product if session_digest is None else self.admin_mini
        if mini and action not in ("poll","cancel"):
            raise DemoError(403,"MINI_LOGIN_REJECTED")
        prefix = "" if not mini else "mini-" if session_digest is None else "mini-admin-"
        result = await self.repository.call(prefix+action, {
            "id": challenge_id, "proof": proof,
            "tokenHash": (session_digest or token_hash)(token), "remember": remember,
        })
        if action == "poll" and result["state"] == "confirmed":
            return {**result, "token": token}
        if not mini and session_digest is None and action == "poll" and result["state"] == "scanned" and challenge_id not in self._follow_checks:
            task = asyncio.create_task(self._check_follow_message(challenge_id, proof))
            self._follow_checks[challenge_id] = task
            task.add_done_callback(lambda _: self._follow_checks.pop(challenge_id, None))
        return result

    async def _check_follow_message(self, challenge_id, proof):
        try:
            claim = await self.repository.call("follow-message-check", {"id": challenge_id, "proof": proof})
            if claim["state"] != "checking":
                return
            identity = WechatIdentity(claim["appId"], claim["openId"], None)
            subscribed_at = await asyncio.to_thread(self.identity.official_account_subscribed_at, identity)
            if subscribed_at is None or subscribed_at < claim["requestedAt"]:
                return
            message_id = self.product_challenge_id(secrets.token_hex(16))
            result = await self.repository.call("follow-message-claim", {
                "id": challenge_id, "proof": proof, "messageId": message_id,
                "subscribedAt": subscribed_at,
            })
            if result["state"] == "claimed":
                url = f"{self.origin}{PREFIX}/scan/{message_id}?source=message"
                await asyncio.to_thread(self.identity.official_account_send_login, identity, url)
        except (DemoError, WechatIdentityError) as error:
            logger.warning("Staging follow message unavailable (%s)", getattr(error, "code", str(error)))

    async def scan(self, challenge_id, *, message=False, admin_route=False):
        challenge_id = matching(challenge_id, CHALLENGE)
        if self.mini_product and not challenge_id.startswith(ADMIN_CHALLENGE_PREFIX):
            raise DemoError(403,"MINI_LOGIN_REQUIRED")
        browser, state = secrets.token_urlsafe(32), challenge_id + secrets.token_hex(16)
        try:
            prefix = ADMIN_PREFIX if admin_route else PREFIX
            callback = self.origin + prefix + "/callback" + ("?source=message" if message else "")
            url = self.identity.official_account_authorization(callback, state)
        except WechatIdentityError:
            raise DemoError(503, "WECHAT_LOGIN_UNAVAILABLE") from None
        await self._mobile_call("message-scan" if message else "scan", challenge_id, browser, oauth=token_hash(state))
        return url, browser

    async def exchange(self, code, state, browser, *, message=False):
        state = matching(state, r"[a-f0-9]{64}")
        challenge_id = state[:32]
        if self.mini_product and not challenge_id.startswith(ADMIN_CHALLENGE_PREFIX):
            raise DemoError(403,"MINI_LOGIN_REQUIRED")
        if not isinstance(code, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,256}", code):
            raise DemoError(400, "WECHAT_LOGIN_INPUT")
        await self._mobile_call("message-exchange" if message else "exchange", challenge_id, browser, oauth=token_hash(state))
        try:
            identity = await asyncio.to_thread(self.identity.official_account_identity, code)
        except WechatIdentityError:
            raise DemoError(502, "WECHAT_LOGIN_UNAVAILABLE") from None
        if challenge_id.startswith(ADMIN_CHALLENGE_PREFIX):
            if message or not self.is_admin_identity(identity.app_id, identity.open_id):
                raise DemoError(403, "ADMIN_WECHAT_IDENTITY_DENIED")
            await self._mobile_call("identity", challenge_id, browser, appId=identity.app_id,
                                    openId=identity.open_id, unionId=identity.union_id)
            return challenge_id, "admin-confirm"
        if message:
            await self._mobile_call("message-identity", challenge_id, browser, appId=identity.app_id,
                                    openId=identity.open_id, unionId=identity.union_id)
            return challenge_id, "message-confirm"
        follow_state, union_id = "unknown", identity.union_id
        try:
            followed, profile_union = await asyncio.to_thread(self.identity.official_account_follow, identity)
        except WechatIdentityError:
            pass
        else:
            follow_state = "followed" if followed else "unfollowed"
            union_id = union_id or profile_union
        await self._mobile_call("identity", challenge_id, browser, appId=identity.app_id,
                                openId=identity.open_id, unionId=union_id)
        return challenge_id, follow_state

    async def mobile(self, challenge_id, browser, body):
        if self.mini_product and not matching(challenge_id,CHALLENGE).startswith(ADMIN_CHALLENGE_PREFIX):
            raise DemoError(403,"MINI_LOGIN_REQUIRED")
        action = body.get("action")
        fields = set(body) - {"action", "challengeId"}
        if matching(challenge_id, CHALLENGE).startswith(ADMIN_CHALLENGE_PREFIX):
            if action != "admin-confirm" or fields:
                raise DemoError(403, "ADMIN_WECHAT_IDENTITY_DENIED")
            saved = await self._mobile_call("follow-status", challenge_id, browser)
            if not self.is_admin_identity(saved["appId"], saved["openId"]):
                raise DemoError(403, "ADMIN_WECHAT_IDENTITY_DENIED")
            return await self._confirm("confirm-followed", challenge_id, browser, unionId=saved["unionId"])
        if action == "send" and fields == {"phone"}:
            phone = matching(body["phone"], r"1[3-9][0-9]{9}")
            if not self.sms.configured():
                raise DemoError(503, "SMS_NOT_CONFIGURED")
            sms_id = secrets.token_hex(16)
            await self._mobile_call("phone-send", challenge_id, browser, phone=phone, smsId=sms_id)
            try:
                await asyncio.to_thread(self.sms.send, phone, sms_id)
            except SmsError as error:
                raise DemoError(502, str(error)) from None
            return {"state": "sent"}
        if action == "verify" and fields == {"phone", "code"}:
            phone = matching(body["phone"], r"1[3-9][0-9]{9}")
            code = matching(body["code"], r"[0-9]{6}")
            result = await self._mobile_call("phone-verify", challenge_id, browser, phone=phone)
            try:
                verified = await asyncio.to_thread(self.sms.verify, phone, result["smsId"], code)
            except SmsError as error:
                raise DemoError(502, str(error)) from None
            if not verified:
                raise DemoError(422, "SMS_CODE_INVALID")
            return await self._confirm("phone-bind", challenge_id, browser, phone=phone, smsId=result["smsId"])
        if not fields and action == "follow":
            result = await self._mobile_call("follow-message-begin", challenge_id, browser)
            return {**result, "url": PROFILE_URL}
        if not fields and action in ("confirm", "confirm-followed", "message-confirm"):
            message = action == "message-confirm"
            saved = await self._mobile_call("message-status" if message else "follow-status", challenge_id, browser)
            identity = WechatIdentity(saved["appId"], saved["openId"], None)
            try:
                followed, union_id = await asyncio.to_thread(self.identity.official_account_follow, identity)
            except WechatIdentityError:
                return {"state": "unknown"}
            if not followed:
                return {"state": "unfollowed"}
            return await self._confirm("message-confirm" if message else "confirm-followed",
                                       challenge_id, browser, unionId=union_id)
        raise DemoError(422, "WECHAT_LOGIN_INPUT")

    async def _confirm(self, action, challenge_id, browser, **fields):
        password_hash = await asyncio.to_thread(hash_password, secrets.token_urlsafe(32))
        return await self._mobile_call(action, challenge_id, browser,
                                       loginName="wx-official-" + secrets.token_hex(10), passwordHash=password_hash, **fields)

    async def remembered_follow(self, user):
        if self.mini_product:
            return {"followStatus":"not-applicable","followQrImage":None}
        result = {"followStatus": "unknown", "followQrImage": None}
        identity = WechatIdentity(user["wechatAppId"], user["wechatOpenId"], None)
        try:
            followed, _ = await asyncio.to_thread(self.identity.official_account_follow, identity)
        except WechatIdentityError:
            return result
        result["followStatus"] = "followed" if followed else "unfollowed"
        if not followed:
            try:
                url = await asyncio.to_thread(self.identity.official_account_follow_qr_url)
            except WechatIdentityError:
                pass
            else:
                result["followQrImage"] = qr(url)
        return result

    async def _mobile_call(self, action, challenge_id, browser, **fields):
        result = await self.repository.call(action, {
            "id": matching(challenge_id, CHALLENGE), "browser": token_hash(matching(browser, PROOF)), **fields,
        })
        if result.get("state") == "expired":
            raise DemoError(409, "WECHAT_LOGIN_EXPIRED")
        return result
