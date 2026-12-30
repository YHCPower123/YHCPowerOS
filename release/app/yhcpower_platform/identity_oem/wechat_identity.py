"""Exchange WeChat login codes on the server for app-scoped identities."""

from collections.abc import Callable
from dataclasses import dataclass
from html import escape
import base64
from http.client import HTTPException
import json
import os
from pathlib import Path
import re
import stat
import threading
import time
from urllib.error import URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from ..site_brand import branded
from ..site_identity import MINI_APP, OFFICIAL_APP


_API_ORIGIN = "https://api.weixin.qq.com"
_RESPONSE_LIMIT = 64 * 1024
_INVALID_RESPONSE = "WECHAT_IDENTITY_RESPONSE_INVALID"
_STAGING_APPS = {"official-account": OFFICIAL_APP, "mini-program": MINI_APP}
STAGING_WECHAT_CREDENTIALS_DIR = Path("/run/yhcpower/staging-wechat")
_STAGING_CREDENTIAL_OWNER = 0
# A scene holds at most 32 characters. The prefix keeps promotion codes apart from login scans.
MINI_INVITE = r"i\.[A-Za-z0-9_-]{22}"


class WechatIdentityError(Exception):
    """A failure safe to report without upstream messages or credentials."""


@dataclass(frozen=True)
class WechatIdentity:
    app_id: str
    open_id: str
    union_id: str | None


def load_platform_admin_wechat(path: Path) -> WechatIdentity:
    try:
        if path.is_symlink():
            raise ValueError
        with os.fdopen(os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
                              | getattr(os, "O_NONBLOCK", 0)), "rb") as file:
            info = os.fstat(file.fileno())
            if not stat.S_ISREG(info.st_mode) or (os.name == "posix" and
                    (info.st_uid not in (0, os.geteuid()) or stat.S_IMODE(info.st_mode) & 0o037)):
                raise ValueError
            data = file.read(1025)
        if len(data) <= 1024:
            value = json.loads(data)
            if (isinstance(value, dict) and set(value) == {"appId", "openId"}
                    and value["appId"] in _STAGING_APPS.values()
                    and isinstance(value["openId"], str) and re.fullmatch(r"[A-Za-z0-9_-]{8,128}", value["openId"])):
                return WechatIdentity(value["appId"], value["openId"], None)
    except (OSError, ValueError):
        pass
    raise ValueError("Invalid Platform Admin WeChat identity file")


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _request(path: str, *, query: dict[str, str] | None = None,
             body: dict[str, object] | str | None = None, timeout: int = 12) -> dict[str, object]:
    url = f"{_API_ORIGIN}{path}"
    if query:
        url += "?" + urlencode(query)
    headers = {"Accept": "application/json"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        # WeChat can render Unicode escapes in custom messages literally.
        data = (body if isinstance(body, str) else json.dumps(body, ensure_ascii=False)).encode("utf-8")
    request = Request(url, headers=headers, data=data)
    try:
        with build_opener(_NoRedirect()).open(request, timeout=timeout) as response:
            raw = response.read(_RESPONSE_LIMIT + 1)
    except (URLError, OSError, HTTPException):
        raise WechatIdentityError("WECHAT_IDENTITY_UPSTREAM_FAILED") from None
    if len(raw) > _RESPONSE_LIMIT:
        raise WechatIdentityError(_INVALID_RESPONSE)
    try:
        payload = json.loads(raw)
    except ValueError:
        raise WechatIdentityError(_INVALID_RESPONSE) from None
    if not isinstance(payload, dict):
        raise WechatIdentityError(_INVALID_RESPONSE)
    errcode = payload.get("errcode", 0)
    if type(errcode) is not int:
        raise WechatIdentityError(_INVALID_RESPONSE)
    if errcode:
        raise WechatIdentityError(f"WECHAT_IDENTITY_API_{errcode}")
    return payload


def _required_text(payload: dict[str, object], key: str) -> str:
    value = payload.get(key)
    if not isinstance(value, str) or not value or value.strip() != value:
        raise WechatIdentityError(_INVALID_RESPONSE)
    return value


def _union_id(payload: dict[str, object]) -> str | None:
    if payload.get("unionid") in (None, ""):
        return None
    return _required_text(payload, "unionid")


def _staging_credential(directory: Path, provider: str) -> tuple[str, str]:
    try:
        payload = read_staging_credential(directory / f"{provider}.json")
        app_id = _STAGING_APPS[provider]
        if not isinstance(payload, dict) or set(payload) != {"appId", "appSecret"} or payload["appId"] != app_id:
            raise ValueError()
        secret = payload["appSecret"]
        if isinstance(secret, str) and re.fullmatch(r"[A-Za-z0-9]{32}", secret):
            return app_id, secret
    except (OSError, ValueError):
        pass
    code = provider.upper().replace("-", "_")
    raise WechatIdentityError(f"WECHAT_{code}_NOT_CONFIGURED") from None


def read_staging_credential(path: Path) -> object:
    flags = (os.O_NOFOLLOW | os.O_NONBLOCK) if os.name == "posix" else os.O_BINARY
    with os.fdopen(os.open(path, os.O_RDONLY | flags), "rb") as handle:
        info = os.fstat(handle.fileno())
        if not stat.S_ISREG(info.st_mode) or (os.name == "posix" and
                (info.st_uid not in (_STAGING_CREDENTIAL_OWNER, os.geteuid()) or info.st_gid != os.getegid()
                 or stat.S_IMODE(info.st_mode) != 0o640)):
            raise ValueError()
        data = handle.read(513)
    if len(data) > 512:
        raise ValueError()
    return json.loads(data)


class WechatIdentityClient:
    def __init__(self, credential: Callable[[str], tuple[str, str]], *, mini_version: str = "trial"):
        self._credential = credential
        # Which published version of the mini program a login code opens: "trial" or "release".
        self._mini_version = mini_version
        self._follow_qr_lock = threading.Lock()
        self._follow_qr: tuple[float, str] | None = None

    @classmethod
    def from_staging_credentials(cls, directory: Path = STAGING_WECHAT_CREDENTIALS_DIR, *, mini_version: str = "trial"):
        return cls(lambda provider: _staging_credential(directory, provider), mini_version=mini_version)

    def configured(self, provider: str) -> bool:
        try:
            self._credential(provider)
        except WechatIdentityError:
            return False
        return True

    def official_account_identity(self, code: str) -> WechatIdentity:
        app_id, secret = self._credential("official-account")
        token = _request("/sns/oauth2/access_token", query={
            "appid": app_id,
            "secret": secret,
            "code": code,
            "grant_type": "authorization_code",
        })
        open_id = _required_text(token, "openid")
        access_token = _required_text(token, "access_token")
        union_id = _union_id(token)
        if union_id is None and token.get("scope") == "snsapi_userinfo":
            profile = _request("/sns/userinfo", query={"access_token": access_token, "openid": open_id, "lang": "zh_CN"})
            if _required_text(profile, "openid") != open_id:
                raise WechatIdentityError(_INVALID_RESPONSE)
            union_id = _union_id(profile)
        return WechatIdentity(app_id, open_id, union_id)

    def _official_account_profile(self, identity: WechatIdentity) -> dict[str, object]:
        app_id, _ = self._credential("official-account")
        if app_id != identity.app_id:
            raise WechatIdentityError(_INVALID_RESPONSE)
        profile = _request("/cgi-bin/user/info", query={
            "access_token": self._official_service_token(), "openid": identity.open_id, "lang": "zh_CN",
        }, timeout=3)
        subscribed = profile.get("subscribe")
        if _required_text(profile, "openid") != identity.open_id or type(subscribed) is not int or subscribed not in (0, 1):
            raise WechatIdentityError(_INVALID_RESPONSE)
        union_id = _union_id(profile)
        if identity.union_id and union_id and identity.union_id != union_id:
            raise WechatIdentityError(_INVALID_RESPONSE)
        return profile

    def official_account_follow(self, identity: WechatIdentity) -> tuple[bool, str | None]:
        profile = self._official_account_profile(identity)
        return bool(profile["subscribe"]), _union_id(profile)

    def official_account_subscribed_at(self, identity: WechatIdentity) -> int | None:
        profile = self._official_account_profile(identity)
        if not profile["subscribe"]:
            return None
        subscribed_at = profile.get("subscribe_time")
        if type(subscribed_at) is not int or subscribed_at <= 0:
            raise WechatIdentityError(_INVALID_RESPONSE)
        return subscribed_at

    def official_account_send_login(self, identity: WechatIdentity, url: str) -> None:
        app_id, _ = self._credential("official-account")
        if app_id != identity.app_id:
            raise WechatIdentityError(_INVALID_RESPONSE)
        reply = _request("/cgi-bin/message/custom/send", query={"access_token": self._official_service_token()}, body={
            "touser": identity.open_id, "msgtype": "text",
            "text": {"content": branded(f'<a href="{escape(url, quote=True)}">点击确认登录源和储</a>\n请只确认由你本人发起的登录。')},
        }, timeout=3)
        if reply.get("errcode") != 0:
            raise WechatIdentityError(_INVALID_RESPONSE)

    def _official_service_token(self) -> str:
        app_id, secret = self._credential("official-account")
        token = _request("/cgi-bin/stable_token", body={
            "appid": app_id, "secret": secret, "grant_type": "client_credential", "force_refresh": False,
        }, timeout=3)
        return _required_text(token, "access_token")

    def official_account_follow_qr_url(self) -> str:
        # One reusable QR for all reminders. It never contains a user or a login challenge.
        with self._follow_qr_lock:
            if self._follow_qr and time.monotonic() < self._follow_qr[0]:
                return self._follow_qr[1]
            reply = _request("/cgi-bin/qrcode/create", query={"access_token": self._official_service_token()}, body={
                "expire_seconds": 86400,
                "action_name": "QR_STR_SCENE",
                "action_info": {"scene": {"scene_str": "yhcpower-desktop-follow"}},
            }, timeout=3)
            url = _required_text(reply, "url")
            try:
                parts = urlsplit(url)
            except ValueError:
                raise WechatIdentityError(_INVALID_RESPONSE) from None
            lifetime = reply.get("expire_seconds")
            if (parts.scheme not in ("http", "https") or parts.netloc != "weixin.qq.com"
                    or not re.fullmatch(r"/q/[A-Za-z0-9_-]{1,200}", parts.path)
                    or parts.query or parts.fragment or type(lifetime) is not int or not 60 < lifetime <= 86400):
                raise WechatIdentityError(_INVALID_RESPONSE)
            self._follow_qr = (time.monotonic() + lifetime - 60, url)
            return url

    def official_account_authorization(self, callback: str, state: str) -> str:
        app_id, _ = self._credential("official-account")
        query = urlencode({"appid": app_id, "redirect_uri": callback, "response_type": "code",
                           "scope": "snsapi_base", "state": state})
        return "https://open.weixin.qq.com/connect/oauth2/authorize?" + query + "#wechat_redirect"

    def mini_program_identity(self, code: str) -> WechatIdentity:
        return self.mini_program_session(code)[0]

    def mini_program_session(self, code: str) -> tuple[WechatIdentity, str]:
        """The signed-in person and their session key, which signs a payment and must stay on the server."""
        app_id, secret = self._credential("mini-program")
        session = _request("/sns/jscode2session", query={
            "appid": app_id,
            "secret": secret,
            "js_code": code,
            "grant_type": "authorization_code",
        })
        key = _required_text(session, "session_key")
        return WechatIdentity(app_id, _required_text(session, "openid"), _union_id(session)), key

    def mini_program_payment(self, path: str, body: str, signature: str) -> dict[str, object]:
        """Virtual payment request. The signature covers the exact text of the body."""
        app_id, secret = self._credential("mini-program")
        token = _request("/cgi-bin/stable_token", body={
            "appid": app_id, "secret": secret, "grant_type": "client_credential", "force_refresh": False,
        }, timeout=5)
        return _request(path, query={"access_token": _required_text(token, "access_token"), "pay_sig": signature},
                        body=body, timeout=8)

    def mini_program_phone(self, code: str) -> str:
        app_id, secret = self._credential("mini-program")
        token = _request("/cgi-bin/stable_token", body={
            "appid": app_id, "secret": secret, "grant_type": "client_credential", "force_refresh": False,
        }, timeout=3)
        reply = _request("/wxa/business/getuserphonenumber",
            query={"access_token": _required_text(token, "access_token")}, body={"code": code}, timeout=3)
        info = reply.get("phone_info")
        if not isinstance(info, dict) or info.get("countryCode") != "86":
            raise WechatIdentityError(_INVALID_RESPONSE)
        watermark = info.get("watermark")
        phone = info.get("purePhoneNumber")
        if not isinstance(watermark, dict) or watermark.get("appid") != app_id or not isinstance(phone, str) or not re.fullmatch(r"1[3-9][0-9]{9}", phone):
            raise WechatIdentityError(_INVALID_RESPONSE)
        return phone

    def mini_login_qr(self, scene: str) -> str:
        """Generate a login code. No identifier other than the opaque scan handle."""
        if not re.fullmatch('[0-9a-f]{32}', scene):
            raise WechatIdentityError(_INVALID_RESPONSE)
        return self._mini_qr(scene)

    def mini_invite_qr(self, scene: str) -> str:
        """Generate the code of one promotion link."""
        if not re.fullmatch(MINI_INVITE, scene):
            raise WechatIdentityError(_INVALID_RESPONSE)
        return self._mini_qr(scene)

    def _mini_qr(self, scene: str) -> str:
        app_id, secret = self._credential("mini-program")
        if app_id != _STAGING_APPS["mini-program"]:
            raise WechatIdentityError(_INVALID_RESPONSE)
        token = _request("/cgi-bin/stable_token", body={
            "appid":app_id, "secret":secret, "grant_type":"client_credential", "force_refresh":False
        }, timeout=4)
        uri = _API_ORIGIN + "/wxa/getwxacodeunlimit?" + urlencode({"access_token":_required_text(token,"access_token")})
        data = json.dumps(dict(page="pages/workspace/index", scene=scene, env_version=self._mini_version,
                               check_path=False, width=360)).encode()
        req = Request(uri, data=data, headers={"Content-Type":"application/json"})
        try:
            with build_opener(_NoRedirect()).open(req, timeout=6) as res:
                image = res.read(180001)
        except (URLError, OSError, HTTPException):
            raise WechatIdentityError("WECHAT_IDENTITY_UPSTREAM_FAILED") from None
        if len(image)>180000 or len(image)<64:
            raise WechatIdentityError(_INVALID_RESPONSE)
        if image.startswith(b"\x89PNG\r\n\x1a\n"):
            fmt="png"
        elif image.startswith(b"\xff\xd8\xff") and image.endswith(b"\xff\xd9"):
            fmt="jpeg"
        else:
            raise WechatIdentityError(_INVALID_RESPONSE)
        import io
        from PIL import Image
        try:
            with Image.open(io.BytesIO(image),formats=("JPEG","PNG")) as qr:
                if not 280<=qr.width==qr.height<=1280:
                    raise WechatIdentityError(_INVALID_RESPONSE)
                qr.verify()
        except (ValueError,OSError,Image.DecompressionBombError,SyntaxError):
            raise WechatIdentityError(_INVALID_RESPONSE) from None
        return "data:image/"+fmt+";base64,"+base64.b64encode(image).decode("ascii")

    def _mini_subscription(self, path, body=None):
        app_id, secret = self._credential("mini-program")
        token = _request("/cgi-bin/stable_token", body={
            "appid":app_id, "secret":secret, "grant_type":"client_credential", "force_refresh":False
        }, timeout=5)
        args = {"query":{"access_token":_required_text(token,"access_token")},"timeout":6}
        if body is not None:
            args["body"]=body
        return _request(path, **args)

    def mini_program_templates(self):
        rows=self._mini_subscription("/wxaapi/newtmpl/gettemplate").get("data")
        if not isinstance(rows,list) or any(not isinstance(x,dict) for x in rows):
            raise WechatIdentityError(_INVALID_RESPONSE)
        return rows

    def send_mini_alarm(self, path, payload):
        # The staging trial only sends an approved card built from a server reservation.
        if (path!="/cgi-bin/message/subscribe/send" or not isinstance(payload,dict)
                or set(payload)!={"touser","template_id","lang","data","page","miniprogram_state"}
                or payload["miniprogram_state"]!="trial" or payload["lang"]!="zh_CN"
                or not isinstance(payload["page"],str)
                or not re.fullmatch(r"pages/alarm/index\?message=[1-9][0-9]{0,15}",payload["page"])
                or not payload["template_id"] or not payload["touser"] or not payload["data"]):
            raise WechatIdentityError("MINI_ALARM_INVALID")
        return self._mini_subscription(path,payload)
