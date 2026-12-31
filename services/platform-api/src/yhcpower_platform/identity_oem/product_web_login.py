"""Same-origin browser adapter for existing product WeChat challenges."""

import asyncio
import math
import re
import secrets
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from time import monotonic, time

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from pydantic import BaseModel, ConfigDict, Field

from ..data_supply.content import content_root
from ..request_guard import request_address
from .account_models import RenameAccountRequest
from .account_service import AccountError, token_hash
from .platform_admin_access import CLIENT as ADMIN_CLIENT
from .staging_wechat_login import MINI_APP
from .wechat_demo import DemoError
from .wechat_identity import WechatIdentityError, WechatIdentity
from typing import Literal

PREFIX = "/api/v2/account/web-login"
SESSION = "__Host-yhcpower-web"
SCAN = "__Host-yhcpower-web-scan"
TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")
COOKIE = {"path": "/", "secure": True, "httponly": True, "samesite": "strict"}
HEADERS = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff"}

CATALOG = {
    ("GET", "/api/v2/catalog/geo-grid/options"),
    ("POST", "/api/v2/catalog/geo-grid/resolve"),
    ("GET", "/api/v2/catalog/price-book"),
    ("GET", "/api/v2/catalog/tou-plans/effective"),
    ("GET", "/api/v2/catalog/tou-plans/effective-year"),
    ("GET", "/api/v2/catalog/proxy-tariffs/effective-year"),
    ("GET", "/api/v2/catalog/proxy-tariffs/current"),
    ("GET", "/api/v2/catalog/proxy-tariffs/effective"),
    ("GET", "/api/v2/catalog/retail-tou-tariffs/residential/effective"),
    ("GET", "/api/v2/catalog/products"),
    ("GET", "/api/v2/knowledge/snapshot"),
    ("GET", "/api/v2/knowledge/outline"),
    ("GET", "/api/v2/knowledge/matches"),
    ("GET", "/api/v2/knowledge/search"),
    ("GET", "/api/v2/ai/status"),
    ("GET", "/api/v2/ai/site-visual-status"),
    ("POST", "/api/v2/ai/chat"),
    ("POST", "/api/v2/ai/site-recognize"),
    ("POST", "/api/v2/ai/site-render"),
}
CLIENT_FILE = re.compile(r"/(?:assets|brand)/[^/\\\x00-\x1f]{1,160}|/(?:visual-v62|models3d)/[^\\\x00-\x1f]{1,240}"
                         r"|/model/[0-9a-f]{16}/[A-Za-z0-9_.-]{1,80}")
# Pictures and lessons of the knowledge library; the route itself decides who may read which file.
KNOWLEDGE_FILE = re.compile(r"/knowledge-v2/(?:assets/(?:thumbs|covers)/[a-z0-9-]+-landscape\.jpg|demos/[0-9]{2}-[a-z0-9-]+\.html|runtime/runtime\.(?:js|css))")
KNOWLEDGE_ARTICLE = re.compile(r"/api/v2/knowledge/articles/[A-Za-z0-9][A-Za-z0-9-]{0,63}")
# The model library: what is published, its files, the interiors for members, and the user's own models.
MODELS_3D = re.compile(r"/api/v2/models-3d(?:/(?:files|interior)/[0-9a-f]{32})?")
OWN_MODELS_3D = re.compile(r"/api/v2/account/(?:models-3d(?:/[0-9a-f-]{36}(?:/file)?)?|twins-3d(?:/[0-9a-f-]{36})?)")
PRODUCT_DETAIL = re.compile(r"/api/v2/catalog/products/[^/]{1,160}")
# Published records that a simulation in the browser starts from. Reads only.
SIMULATION_READ = re.compile(
    r"/api/v2/catalog/(?:product-scenes(?:/[^/]{1,160}(?:/methods)?)?|wind-parameters/(?:head|changes)"
    r"|weather-resources/(?:distribution|metadata|annual)|load-policy/(?:current|configurations|calendar-preset)"
    r"|calculation-rules/current|realtime-tariffs/(?:month|year)|proxy-tariff-rules|mechanism-prices|esg-market-references|province-carbon-references|storage-revenue-references)"
    r"|/api/v2/system/(?:(?:simulation-presets|coupled-parameter-suites|financial-capability|data-recognition-plugin)(?:/releases/[^/]{1,160})?"
    r"|simulation-preview-defaults/[A-Z]{1,20}|storage-threshold-settings)")
WEB_PAYMENT = "/api/v2/account/payment"
ENERGY_MAP = re.compile(r"/api/v2/energy-map(?:/files/[a-z]+(?:-[0-9]{6})?|/items/[1-9][0-9]{0,18}|/private/[0-9]{2}0000)?")
# The own team; the route signs the caller in and checks what is theirs.
TEAM = re.compile(r"(?:GET|POST|PUT|DELETE) /api/v2/team|POST /api/v2/team/(?:invites|join)|DELETE /api/v2/team/invites/[0-9a-f-]{36}|(?:PUT|DELETE) /api/v2/team/members/[0-9a-f-]{36}|"
                  + r"(?:GET|PUT) {b}/wallet|PUT {b}/wallet/members/{u}|(?:GET|POST) {b}/knowledge|(?:GET|PUT|DELETE) {b}/knowledge/{a}|PUT {b}/knowledge/{a}/shown"
                  r"|POST {b}/knowledge/{a}/files|(?:GET|DELETE) {b}/knowledge/{a}/files/{u}".format(b="/api/v2/team", u="[0-9a-f-]{36}", a="TEAM-[0-9a-f-]{36}"))
# The own projects, in the same way.
PROJECTS = re.compile(r"(?:GET|POST) /api/v2/account/projects|PUT /api/v2/account/projects/[0-9a-f-]{36}|POST /api/v2/account/projects/[0-9a-f-]{36}/stages"
                      r"|(?:PUT|DELETE) /api/v2/account/projects/[0-9a-f-]{36}/retired|(?:POST|DELETE) /api/v2/account/projects/[0-9a-f-]{36}/transfer|POST /api/v2/account/projects/transfer/(?:look|accept)")
# 项目大厅, for the accounts that were let in.
HALL = re.compile(r"GET {b}(?:/map|/listings/{u}(?:/files/{u})?)?|PUT {b}/listings/{u}(?:/(?:files|roles)/{u})?|DELETE {b}/listings/{u}/(?:files|roles|quotes)/{u}"
                  r"|POST {b}/(?:accept|listings(?:/{u}/(?:submit|withdraw|invite|choose|roles|deposit|quotes|files))?)".format(b="/api/v2/account/hall", u="[0-9a-f-]{36}"))
# 工程记录 of a project, its files, and the templates.
SALE = re.compile(r"(?:GET|PUT) {b}/bills/{u}|GET {b}(?:/prices/[0-9]{{4}}-[0-9]{{2}})?|POST {b}/(?:agreements|bills|shares)|POST {b}/bills/{u}/(?:state|receipts(?:/{u}/back)?)|PUT {b}/bills/{u}/invoice"
                  r"|POST {b}/parties/{u}/(?:code|payouts(?:/{u}/back)?)|DELETE {b}/parties/{u}/link|GET /api/v2/account/project-shares|POST /api/v2/account/project-shares/(?:look|accept)"
                  .format(b="/api/v2/account/projects/[0-9a-f-]{36}/sale", u="[0-9a-f-]{36}"))
# 后评估 of a project.
REVIEW = re.compile(r"(?:GET|PUT) {b}|POST {b}/forecasts|PUT {b}/(?:months/[0-9]{{4}}-[0-9]{{2}}|years/[0-9]{{1,2}})".format(b="/api/v2/account/projects/[0-9a-f-]{36}/review"))
# 融资资料 and 绿证 of a project.
PACKS = re.compile(r"(?:GET|POST) {b}/financing|DELETE {b}/financing/{u}|(?:GET|POST) {b}/green|(?:PUT|DELETE) {b}/green/{u}|POST {b}/green/{u}/files|GET {b}/green/files/{u}"
                   .format(b="/api/v2/account/projects/[0-9a-f-]{36}", u="[0-9a-f-]{36}"))
BUILD = re.compile(r"(?:GET|POST) /api/v2/account/projects/[0-9a-f-]{36}/build|POST /api/v2/account/projects/[0-9a-f-]{36}/build/steps(?:/[0-9a-f-]{36}/files)?"
                   r"|PUT /api/v2/account/projects/[0-9a-f-]{36}/build/steps/[0-9a-f-]{36}|(?:GET|DELETE) /api/v2/account/projects/[0-9a-f-]{36}/build/files/[0-9a-f-]{36}"
                   r"|(?:GET|POST) /api/v2/account/build-templates|(?:PUT|DELETE) /api/v2/account/build-templates/[0-9a-f-]{36}"
                   r"|(?:GET|POST) /api/v2/account/projects/[0-9a-f-]{36}/orders|(?:GET|PUT) /api/v2/account/projects/[0-9a-f-]{36}/orders/[0-9a-f-]{36}"
                   r"|GET /api/v2/account/projects/[0-9a-f-]{36}/upkeep(?:/devices/[0-9a-f-]{36})?|POST /api/v2/account/projects/[0-9a-f-]{36}/upkeep/(?:devices|dates)"
                   r"|PUT /api/v2/account/projects/[0-9a-f-]{36}/upkeep/(?:devices|dates)/[0-9a-f-]{36}(?:/handled)?|DELETE /api/v2/account/projects/[0-9a-f-]{36}/upkeep/(?:devices|dates)/[0-9a-f-]{36}"
                   # The same record from the mini program.
                   r"|(?:GET|POST) /api/v2/account/web-login/mini/build|GET /api/v2/account/web-login/mini/build/[0-9a-f-]{36}/(?:build|orders/[0-9a-f-]{36})"
                   r"|PUT /api/v2/account/web-login/mini/build/[0-9a-f-]{36}/build/steps/[0-9a-f-]{36}|POST /api/v2/account/web-login/mini/build/[0-9a-f-]{36}/build/steps/[0-9a-f-]{36}/files"
                   r"|(?:GET|DELETE) /api/v2/account/web-login/mini/build/[0-9a-f-]{36}/build/files/[0-9a-f-]{36}")
WEB_ROUTES = {
    ("GET", "/"), ("GET", "/login"), ("GET", "/workspace"), ("GET", "/workspace/brand.png"),
    ("GET", PREFIX + "/session"), ("PATCH", PREFIX + "/session"), ("DELETE", PREFIX + "/session"),
    ("POST", PREFIX + "/start"), ("POST", PREFIX + "/poll"),
    ("GET", "/api/v2/knowledge/public-snapshot"), ("GET", "/api/v2/system/desktop-home-info"), ("GET", "/api/v2/system/map-source"), ("POST", "/api/v2/system/map-source/refused"),
    ("GET", "/api/v2/sync/heads"), ("GET", "/api/v2/knowledge/home"),
    ("GET", "/api/v2/account/access"), ("POST", "/api/v2/account/enquiries"),
    ("GET", "/api/v2/system/platform-contact"), ("GET", "/api/v2/system/platform-contact/wechat-support"),
    # The question about a code of 融资资料: open to everybody unless the admin says otherwise.
    ("GET", "/workspace/check"), ("POST", "/api/v2/financing/check"),
    ("GET", "/about"), ("GET", "/download"), ("GET", "/download/verify"), ("GET", PREFIX + "/download"),
    ("GET", PREFIX + "/voice"), ("POST", PREFIX + "/voice"),
    ("GET", "/mini-login"), ("POST", PREFIX + "/mini/start"), ("POST", PREFIX + "/mini/session"), ("POST", PREFIX + "/mini/verify-phone"), ("POST", PREFIX + "/mini/team"),
}


@dataclass
class WebScan:
    proof: dict[str, str]
    expires: float
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


class MiniCode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(pattern=r"^[A-Za-z0-9_-]{1,256}$")


class MiniPhoneVerification(MiniCode):
    phoneCode: str = Field(pattern=r"^[A-Za-z0-9_-]{1,256}$")


class MiniTicket(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ticket: str = Field(pattern=f"^{TOKEN.pattern}$")
    link: bool = Field(False,strict=True)
    create_account: bool = Field(False,strict=True,alias="register")


class MiniApproval(MiniCode):
    scene: str = Field(pattern=r"^[0-9a-f]{32}$")
    action: Literal["identify","confirm","register"]
    nickname: str|None=Field(None,min_length=1,max_length=30,pattern=r"^[^\x00-\x1f\x7f<>]+$")


class WebLogin:
    def __init__(self, official, accounts, origin, *, simulate=False, mini_exchange=None, mini_phone_exchange=None, client_dir=None):
        self.client_dir = client_dir.resolve() if client_dir else None
        self.official = official
        self.accounts = accounts
        self.origin = origin
        self.host = origin.removeprefix("https://")
        self.simulate = simulate
        self.mini_product = getattr(official,"mini_product",False) is True
        self.mini_exchange = mini_exchange
        self.mini_phone_exchange = mini_phone_exchange

    @staticmethod
    def from_admin(request):
        """The admin shares this address, so its requests carry the web cookie too. They are the administrator's alone."""
        return ADMIN_CLIENT in request.headers.getlist("x-yhcpower-client-id")

    def is_catalog_request(self, request):
        return (request.headers.getlist("host") == [self.host]
                and not self.from_admin(request)
                and self.consumer_route(request)
                and (self.simulate or SESSION in request.cookies))

    def is_payment_request(self, request):
        return (request.headers.getlist("host") == [self.host]
                and not self.from_admin(request)
                and SESSION in request.cookies
                and request.headers.get("authorization") is None)

    @staticmethod
    def payment_route(request):
        path = request.url.path
        return (request.method == "GET" and path == WEB_PAYMENT
                or request.method == "POST" and (path == WEB_PAYMENT + "/orders"
                    or re.fullmatch(WEB_PAYMENT + r"/orders/[0-9a-f-]{36}/check", path)))

    @staticmethod
    def consumer_route(request):
        return ((request.method, request.url.path) in CATALOG
                or request.method == "GET" and (PRODUCT_DETAIL.fullmatch(request.url.path) or KNOWLEDGE_FILE.fullmatch(request.url.path)
                                                or KNOWLEDGE_ARTICLE.fullmatch(request.url.path) or SIMULATION_READ.fullmatch(request.url.path)))

    def local_request_allowed(self, request):
        if request.headers.getlist("host") != [self.host]:
            return False
        pair = request.method, request.url.path
        return (pair in WEB_ROUTES or self.consumer_route(request) or self.payment_route(request)
                or (self.client_dir is not None and request.method == "GET" and CLIENT_FILE.fullmatch(request.url.path))
                or (request.method == "GET" and
                    re.fullmatch(r"/api/v2/projects/cloud(?:/[0-9a-f-]{36}(?:/draft|/summary|/files/[0-9a-f]{64})?)?", request.url.path))
                or pair == ("POST", "/api/v2/projects/cloud/h5")
                or request.method == "DELETE" and re.fullmatch(r"/api/v2/projects/cloud/[0-9a-f-]{36}", request.url.path)
                or (request.method in ("GET", "PUT") and
                    re.fullmatch(r"/api/v2/projects/cloud/[0-9a-f-]{36}/visual-design", request.url.path))
                or request.method == "GET" and (MODELS_3D.fullmatch(request.url.path) or ENERGY_MAP.fullmatch(request.url.path))
                or request.method in ("GET", "PUT", "DELETE") and OWN_MODELS_3D.fullmatch(request.url.path)
                or TEAM.fullmatch(" ".join(pair)) or PROJECTS.fullmatch(" ".join(pair)) or BUILD.fullmatch(" ".join(pair)) or SALE.fullmatch(" ".join(pair)) or REVIEW.fullmatch(" ".join(pair)) or PACKS.fullmatch(" ".join(pair)) or HALL.fullmatch(" ".join(pair))
                or pair == ("POST", "/api/v2/account/wechat-demo/mobile-action")
                or request.method == "GET" and (request.url.path in ("/health/ready", "/version")
                    or re.fullmatch(r"/api/v2/account/wechat-demo/mobile/[a-f0-9]{32}", request.url.path)))

    def check(self, request, *, write=False):
        origins = request.headers.getlist("origin")
        if (request.headers.getlist("host") != [self.host]
                or request.headers.get("authorization") is not None
                or request.headers.get("x-yhc-consumption-session") is not None
                or (origins != [self.origin] and (write or origins))):
            raise HTTPException(403, "WEB_LOGIN_ORIGIN_REJECTED", headers=HEADERS)

    @staticmethod
    def read_cookie(request, name):
        value = request.cookies.get(name, "")
        cookies = ";".join(request.headers.getlist("cookie"))
        if TOKEN.fullmatch(value) and len(re.findall(r"(?:^|;\s*)" + re.escape(name) + "=", cookies)) == 1:
            return value
        return None

    @staticmethod
    async def call(operation, *args):
        try:
            return await operation(*args)
        except (AccountError, DemoError) as error:
            raise HTTPException(error.status, error.code, headers=HEADERS) from None

    @staticmethod
    def mini_member(who):
        """The mini program's own identity. Without the UnionID: earlier accounts are never matched."""
        if who.app_id != MINI_APP:
            raise HTTPException(403, "MINI_LOGIN_REJECTED", headers=HEADERS)
        return WechatIdentity(who.app_id, who.open_id, None)

    @staticmethod
    def view(user):
        return {key: user[key] for key in ("userId", "displayName", "expiresAt")}

    async def current_user(self, request):
        self.check(request, write=request.method != "GET")
        token=self.read_cookie(request, SESSION)
        if self.mini_product:
            if not token:
                raise HTTPException(401,"ACCOUNT_SESSION_REQUIRED",headers=HEADERS)
            record=await self.call(self.official.repository.call,"mini-web-check",{"proof":token_hash(token)})
            if not record.get("userId"):
                raise HTTPException(401,"ACCOUNT_SESSION_REQUIRED",headers=HEADERS)
        return await self.call(self.accounts.authenticate_token, token)

    async def catalog_context(self, request):
        user = await self.current_user(request)
        return {"trustKind": "TRUSTED_ADAPTER", "provenanceRef": "web-user-session",
                "subject": {"user": {"contractVersion": "1.0.0", "userId": user["userId"]}},
                "platformAdministrator": False, "edition": {"defaultCountry": "CN"},
                "grants": [{"grantRef": "web-user-session", "countryCodes": ["CN"],
                            "featureCodes": ["GEO_GRID", "TOU_PERIOD", "PROXY_TARIFF", "RETAIL_TOU_TARIFF", "PRODUCT_CATALOG",
                                             "WEATHER_RESOURCE", "LOAD_POLICY", "REALTIME_TARIFF"],
                            "operations": ["READ"], "scope": {"scopeType": "GLOBAL", "ownerOemId": None}}]}

    def router(self):
        router = APIRouter()
        official, accounts = self.official, self.accounts
        check, read_cookie, call, view = self.check, self.read_cookie, self.call, self.view
        scans = {}
        slots = asyncio.Lock()
        tickets = {}

        def html(name, *, embedded=False, workspace=False):
            nonce = secrets.token_urlsafe(18)
            source = Path(__file__).with_name(name).read_text(encoding="utf-8")
            ancestors = "'self'" if embedded else "'none'"
            frames = "frame-src 'self'; " if workspace else ""
            source=source.replace("__MINI_PRODUCT_ENABLED__", "true" if self.mini_product else "false")
            return HTMLResponse(source.replace("__NONCE__", nonce).replace("__MINI_PHONE_ENABLED__", "true" if self.mini_phone_exchange else "false"), headers={
                **HEADERS,
                "Content-Security-Policy": f"default-src 'none'; frame-ancestors {ancestors}; base-uri 'none'; "
                f"form-action 'none'; connect-src 'self'; img-src 'self' data:{' blob:' if workspace else ''}; {frames}"
                f"script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'",
            })

        async def cancel(request):
            nonce = read_cookie(request, SCAN)
            if nonce is None:
                return
            key = token_hash(nonce)
            scan = scans.get(key)
            if scan is not None:
                async with scan.lock:
                    if scans.pop(key, None) is scan:
                        await call(official.desktop, "cancel", scan.proof)

        @router.get("/login")
        async def page(request: Request):
            check(request)
            return html("product_web_login.html", embedded=request.query_params.get("inline") == "1")

        @router.get("/mini-login")
        async def mini_page(request: Request):
            check(request)
            return html("product_mini_login.html")

        from .mini_notifications import attach_preferences
        attach_preferences(router,self)

        async def mini_identity(request, code):
            check(request)
            if not self.mini_product or self.mini_exchange is None:
                raise HTTPException(404, "MINI_LOGIN_UNAVAILABLE", headers=HEADERS)
            try:
                accounts.throttle("mini-entry:"+request_address(request))
                who=await asyncio.to_thread(self.mini_exchange,code)
            except AccountError as error:
                raise HTTPException(error.status,error.code,headers=HEADERS) from None
            except WechatIdentityError:
                raise HTTPException(401,"MINI_LOGIN_REJECTED",headers=HEADERS) from None
            return self.mini_member(who)

        async def mini_account(request, code):
            """The account of whoever holds the phone, for parts of the program that the mini program reaches (the team)."""
            return await call(official.mini_owner, await mini_identity(request, code))
        self.mini_account = mini_account

        @router.post(PREFIX + "/mini/messages")
        async def mini_messages(request: Request, response: Response, body: MiniCode):
            who=await mini_identity(request,body.code)
            owner=await call(official.mini_owner,who)
            inbox=await call(official.repository.call,"message-read",{"appId":who.app_id,"openId":who.open_id})
            from .energy_alarm_resident import mini_launch_hub
            alarms=await asyncio.to_thread(mini_launch_hub().inbox,who,owner)
            response.headers.update(HEADERS)
            return {**inbox,"rows":sorted(alarms+inbox["rows"],key=lambda item:item["at"],reverse=True)}

        @router.post(PREFIX + "/mini/authorize")
        async def mini_authorize(request: Request, response: Response, body: MiniApproval):
            who=await mini_identity(request,body.code)
            if body.nickname is not None and (body.action!="register" or not body.nickname.strip()):
                raise HTTPException(422,"MINI_LOGIN_ACTION_INVALID",headers=HEADERS)
            result=await call(official.mini_action,body.action,who,body.scene,body.nickname)
            response.headers.update(HEADERS)
            return {key:result[key] for key in ("state","target") if key in result}

        @router.post(PREFIX + "/mini/start")
        async def mini_start(request: Request, response: Response, body: MiniCode):
            check(request)
            if self.mini_exchange is None:
                raise HTTPException(503, "MINI_LOGIN_UNAVAILABLE", headers=HEADERS)
            try:
                accounts.throttle("mini-web:" + request_address(request))
                identity = await asyncio.to_thread(self.mini_exchange, body.code)
            except AccountError as error:
                raise HTTPException(error.status, error.code, headers=HEADERS) from None
            except WechatIdentityError as error:
                unavailable = str(error).endswith("NOT_CONFIGURED")
                raise HTTPException(503 if unavailable else 401,
                                    "MINI_LOGIN_UNAVAILABLE" if unavailable else "MINI_LOGIN_REJECTED",
                                    headers=HEADERS) from None
            now = monotonic()
            for key, (expires, _) in list(tickets.items()):
                if expires <= now:
                    tickets.pop(key, None)
            if len(tickets) >= 128:
                raise HTTPException(429, "MINI_LOGIN_LIMIT", headers=HEADERS)
            ticket = secrets.token_urlsafe(32)
            if self.mini_product:
                identity=self.mini_member(identity)
            tickets[token_hash(ticket)] = (now + 300, identity)
            response.headers.update(HEADERS)
            return {"url": self.origin + "/mini-login#" + ticket}

        @router.post(PREFIX + "/mini/verify-phone")
        async def verify_mini_phone(request: Request, response: Response, body: MiniPhoneVerification):
            check(request)
            if self.mini_exchange is None or self.mini_phone_exchange is None:
                raise HTTPException(503, "MINI_PHONE_UNAVAILABLE", headers=HEADERS)
            try:
                accounts.throttle("mini-phone:" + request_address(request))
                identity = await asyncio.to_thread(self.mini_exchange, body.code)
                if self.mini_product:
                    identity=self.mini_member(identity)
                owner = (await call(official.mini_owner,identity) if self.mini_product
                         else await accounts.mini_phone_owner(identity))
                phone = await asyncio.to_thread(self.mini_phone_exchange, body.phoneCode)
                await accounts.record_mini_phone(owner, phone)
            except AccountError as error:
                raise HTTPException(error.status, error.code, headers=HEADERS) from None
            except WechatIdentityError as error:
                unavailable = str(error).endswith(("NOT_CONFIGURED", "UPSTREAM_FAILED"))
                raise HTTPException(503 if unavailable else 401,
                                    "MINI_PHONE_UNAVAILABLE" if unavailable else "MINI_PHONE_REJECTED",
                                    headers=HEADERS) from None
            response.headers.update(HEADERS)
            return {"verified": True}

        @router.post(PREFIX + "/mini/session")
        async def mini_session(request: Request, response: Response, body: MiniTicket):
            check(request, write=True)
            if (body.link and self.mini_product) or (body.create_account and not self.mini_product):
                raise HTTPException(422,"MINI_LOGIN_ACTION_INVALID",headers=HEADERS)
            key = token_hash(body.ticket)
            pending = tickets.pop(key, None)
            if pending is None or pending[0] <= monotonic():
                raise HTTPException(401, "MINI_LOGIN_EXPIRED", headers=HEADERS)
            previous = read_cookie(request, SESSION)
            try:
                if body.create_account:
                    await call(official.mini_action,"register-self",pending[1])
                if body.link:
                    await call(accounts.authenticate_token, previous)
                token = (await call(official.mini_web_session,pending[1]) if self.mini_product else
                         await call(accounts.mini_web_session, pending[1], previous if body.link else None))
            except HTTPException as error:
                if body.link and error.status_code == 401:
                    tickets[key] = pending
                raise
            response.headers.update(HEADERS)
            if token is None:
                tickets[key] = pending
                return {"state": "register-required" if self.mini_product else "link-required"}
            if previous and previous != token:
                # A legacy cookie cannot authenticate or link to the new launch.
                if not self.mini_product or (await call(official.repository.call,"mini-web-check",
                                                       {"proof":token_hash(previous)})).get("userId"):
                    await call(accounts.logout, previous)
            response.set_cookie(SESSION, token, **COOKIE)
            return {"state": "confirmed"}

        def client_page():
            # Vue sets element styles, so inline styles are allowed. The shared schema checks compile
            # with Function(), so eval is allowed too. Scripts themselves stay same-origin files.
            return FileResponse(self.client_dir / "index.html", media_type="text/html", headers={
                **HEADERS,
                "Content-Security-Policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; "
                # The base map comes straight from 天地图.
                "connect-src 'self' https://*.tianditu.gov.cn; img-src 'self' data: blob:; font-src 'self' data:; frame-src 'self'; "
                "worker-src 'self' blob:; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'",
            })

        @router.get("/")
        @router.get("/workspace")
        async def workspace(request: Request):
            check(request)
            # The mini program embeds /workspace, a page for looking things up. It has no AI and no voice input:
            # WeChat requires a filing for those that the platform does not have yet.
            mini = request.query_params.get("entry") == "mini" or "miniprogram" in request.headers.get("user-agent", "").lower()
            if self.client_dir is not None and not mini:
                # /workspace is the website's address from before it had its own page.
                return client_page() if request.url.path == "/" else RedirectResponse("/", 302, headers=HEADERS)
            return html("product_web_workspace.html", workspace=True)

        if self.client_dir is not None:
            @router.get("/assets/{name}", include_in_schema=False)
            @router.get("/brand/{name}", include_in_schema=False)
            @router.get("/visual-v62/{name:path}", include_in_schema=False)
            @router.get("/models3d/{name:path}", include_in_schema=False)
            # The calculation model, one folder per version, for signed-in users.
            # The browser runs it; nothing is calculated here.
            @router.get("/model/{name:path}", include_in_schema=False)
            async def client_file(request: Request, name: str):
                check(request)
                folder = request.url.path.split("/", 2)[1]
                if folder == "model":
                    await self.current_user(request)
                root = self.client_dir / folder
                if folder in ("models3d", "visual-v62") and (content := content_root(f"web/{folder}")) and (content / name).is_file():
                    root = content.resolve()
                path = (root / name).resolve()
                if not path.is_relative_to(root) or not path.is_file():
                    raise HTTPException(404, "Not Found")
                cache = {"assets": "public, max-age=31536000, immutable",
                         "model": "private, max-age=31536000, immutable",
                         "brand": "public, max-age=300"}.get(folder, "public, max-age=86400")
                return FileResponse(path, headers={"Cache-Control": cache, "X-Content-Type-Options": "nosniff",
                                                   "Content-Security-Policy": "frame-ancestors 'self'"})

        @router.get("/workspace/brand.png")
        async def brand(request: Request):
            check(request)
            return Response(Path(__file__).with_name("product_web_brand.png").read_bytes(), media_type="image/png",
                            headers={"Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff"})

        @router.post(PREFIX + "/start")
        async def start(request: Request, response: Response):
            check(request, write=True)
            try:
                accounts.throttle("wechat-web:" + request_address(request))
            except AccountError as error:
                raise HTTPException(error.status, error.code, headers=HEADERS) from None
            await cancel(request)
            async with slots:
                now = monotonic()
                for key, scan in list(scans.items()):
                    if scan.expires <= now:
                        scans.pop(key, None)
                if len(scans) >= 512:
                    raise HTTPException(429, "WEB_SCAN_LIMIT", headers=HEADERS)
                challenge = await call(official.web_start if self.mini_product else official.start)
                remaining = datetime.fromisoformat(challenge["expiresAt"]).timestamp() - time()
                if remaining <= 0:
                    raise HTTPException(503, "WEB_SCAN_EXPIRED", headers=HEADERS)
                nonce = secrets.token_urlsafe(32)
                scans[token_hash(nonce)] = WebScan(
                    {key: challenge[key] for key in ("challengeId", "proof")}, monotonic() + remaining,
                )
            response.set_cookie(SCAN, nonce, max_age=math.ceil(remaining), **COOKIE)
            response.headers.update(HEADERS)
            result = {key: challenge[key] for key in ("qrImage", "expiresAt")}
            if self.mini_product:
                result["mode"]="mini-program"
            if self.simulate and "scanPath" in challenge:
                result["simulationPath"] = challenge["scanPath"]
            return result

        @router.post(PREFIX + "/poll")
        async def poll(request: Request, response: Response):
            check(request, write=True)
            response.headers.update(HEADERS)
            nonce = read_cookie(request, SCAN)
            key = token_hash(nonce) if nonce else None
            scan = scans.get(key)
            if scan is None:
                return {"state": "expired"}
            async with scan.lock:
                if scans.get(key) is not scan or scan.expires <= monotonic():
                    return {"state": "expired"}
                result = await call(official.desktop, "poll", scan.proof)
                if result["state"] in ("waiting", "scanned"):
                    return {"state": result["state"]}
                scans.pop(key, None)
                response.delete_cookie(SCAN, **COOKIE)
                if result["state"] != "confirmed":
                    return {"state": "expired"}
                token = result["token"]
                user = await call(accounts.authenticate_token, token)
                response.set_cookie(SESSION, token, **COOKIE)
                return {"state": "confirmed", "user": view(user)}

        @router.get(PREFIX + "/session")
        async def session(request: Request, response: Response):
            check(request)
            response.headers.update(HEADERS)
            return view(await self.current_user(request))

        @router.patch(PREFIX + "/session")
        async def rename(request: Request, response: Response, body: RenameAccountRequest):
            check(request, write=True)
            response.headers.update(HEADERS)
            return view(await call(accounts.rename_token, read_cookie(request, SESSION), body.displayName))

        @router.delete(PREFIX + "/session")
        async def logout(request: Request):
            check(request, write=True)
            token = read_cookie(request, SESSION)
            if token is not None:
                await call(accounts.logout, token)
            response = Response(status_code=204, headers=HEADERS)
            response.delete_cookie(SESSION, **COOKIE)
            return response

        return router


def create_product_web_login_router(official, accounts, origin):
    return WebLogin(official, accounts, origin).router()
