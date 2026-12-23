"""An opt-in acceptance boundary for one existing product API and its dedicated DB.

The deployment approves two pre-existing accounts and two immutable releases.
No public route provisions a user, chooses a tenant or changes a budget.
"""
from contextvars import ContextVar
from dataclasses import dataclass
import os
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit
from uuid import UUID

from fastapi import HTTPException
from fastapi.responses import JSONResponse

from ..consumption_billing import ACCOUNT_TOKEN_HEADER, metering_token
from ..identity_oem.account_service import AccountError
from ..identity_oem.product_web_login import SESSION, WebLogin
from .models import KnowledgeError
from .reading import source_fingerprint
from .repository import PostgresKnowledgeRepository

PREFIX = "yhcpower_trial_"
CHAT = "/api/v2/ai/chat"
CHECK = "/api/v2/ai/knowledge/check"
WEB_LOGIN = "/api/v2/account/web-login"
DESKTOP_LOGIN = "/api/v2/account/wechat"
# Only authenticated, existing knowledge consumers. Binary packages and admin
# surfaces are intentionally excluded because they bypass publication projections.
READ = {
    ("GET", "/api/v2/knowledge/snapshot"), ("GET", "/api/v2/knowledge/search"),
    ("GET", "/api/v2/ai/rules"), ("GET", "/api/v2/ai/status"), ("POST", CHAT), ("POST", CHECK),
}
OPEN = {
    ("GET", "/health/live"), ("GET", "/health/ready"), ("GET", "/version"),
    ("GET", "/"), ("GET", "/workspace"), ("GET", "/workspace/brand.png"), ("GET", "/login"),
    ("POST", WEB_LOGIN+"/start"), ("POST", WEB_LOGIN+"/poll"), ("DELETE", WEB_LOGIN+"/session"),
    ("POST", DESKTOP_LOGIN+"/start"), ("POST", DESKTOP_LOGIN+"/poll"),
    ("POST", DESKTOP_LOGIN+"/cancel"), ("GET", "/auth/wechat/callback"), ("POST", "/auth/wechat/mobile"),
}
ACCOUNT = {
    ("GET", "/api/v2/account/session"), ("POST", "/api/v2/account/logout"),
    ("GET", "/api/v2/account/catalog/read-context"), ("GET", "/api/v2/account/catalog/read-authorization"),
}
FORBIDDEN_SETTINGS = (
    "AI_SETTINGS_FILE", "LIVE_COMMERCE", "WECHAT_PAY_CONFIG_FILE", "ALIPAY_PAY_CONFIG_FILE",
    "ENABLE_ACCOUNT_FUNDS", "ENABLE_WECHAT_WALLET_RECHARGE", "OEM_SIGNING_KEY_FILE",
    "ARK_SITE_API_KEY_FILE", "SITE_RENDER_MODEL",
)


def trial_scope(settings):
    value = os.getenv("YHCPOWER_KNOWLEDGE_TRIAL")
    url = settings.database_url.get_secret_value() if settings.database_url else ""
    if value is None and PREFIX not in unquote(url).lower() and not os.getenv("YHCPOWER_TRIAL_DEEPSEEK_BUDGET"):
        return None
    if not value:
        raise ValueError("Trial approval required")
    scope = UUID(value)
    parsed = urlsplit(url)
    local = settings.environment == "dev" and parsed.hostname in ("127.0.0.1", "localhost", "::1")
    staged = (settings.environment == "staging" and settings.product_wechat_official
              and settings.wechat_login_origin == "https://staging.example.com")
    if (not (local or staged) or parsed.path != "/"+PREFIX+scope.hex or parsed.query or parsed.fragment
            or parsed.scheme not in ("postgres", "postgresql") or parsed.username != "yhcpower_runtime"
            or not parsed.hostname or settings.acceptance_profile or settings.staging_wechat_simulator
            or settings.wechat_app_id or settings.platform_admin_origin
            or any(os.getenv("YHCPOWER_"+name) for name in FORBIDDEN_SETTINGS)):
        raise ValueError("A dedicated trial database and isolated product settings are required")
    return scope


def pin(article, category):
    # Cover the retrieval index, media, publication flags and directory as well as the reader text.
    return source_fingerprint({"article": article, "category": category})


def visible_publication(data, pins, monthly):
    categories = {row["id"]: row for row in data["categories"]}
    articles = []
    for row in data["articles"]:
        tier = row.get("visibility")
        category = categories.get(row["categoryId"])
        if (tier == "GUEST" or monthly and tier == "MEMBER") and category and (
                row["desktop"] and row["ai"] and pin(row, category) == pins.get(tier)):
            articles.append(row)
    visible = {row["categoryId"] for row in articles}
    return {**data, "articles": articles, "categories": [categories[key] for key in categories if key in visible]}


@dataclass(frozen=True)
class Reader:
    actor: UUID
    monthly: bool
    public_pin: str
    monthly_pin: str
    budget: UUID | None
    limit: int
    deadline: int


def denied():
    return HTTPException(403, "TRIAL_ACCESS_DENIED")


@dataclass(frozen=True)
class TrialDeepSeek:
    """Staging only. The platform must provision a separately billed, scope-bound mount."""

    scope: UUID
    budget: UUID

    def configuration(self):
        from ..ai_models import SettingsFile
        directory = Path("/run/yhcpower-trials") / self.scope.hex / self.budget.hex
        path = directory / "settings.json"
        if path.resolve() != path or not path.is_file():
            raise HTTPException(503, "TRIAL_MODEL_BUDGET_REQUIRED")
        config = SettingsFile(path).read()
        if (not config.chatEnabled or not config.knowledgeEnabled or config.chatProvider != "deepseek"
                or config.deepseek.model != "deepseek-flash" or not config.deepseek.apiKey
                or config.qwen.apiKey):
            raise HTTPException(503, "TRIAL_MODEL_BUDGET_REQUIRED")
        return config

    async def complete(self, model, messages, tokens, ordinal):
        from ..ai_models import invoke
        return await invoke(self.configuration(), "deepseek", model, messages, tokens)


class TrialWebLogin(WebLogin):
    @staticmethod
    def consumer_route(request):
        return WebLogin.consumer_route(request) or (request.method, request.url.path) == ("POST", CHECK)


class TrialLogin:
    """Let the product verify the entire challenge. Gate the result before returning a session."""

    def __init__(self, original, accounts, repository):
        self.original, self.accounts, self.repository = original, accounts, repository

    async def start(self):
        return await self.original.start()

    async def desktop_session(self, token, replacement):
        return await self.original.desktop_session(token, replacement)

    async def desktop(self, action, body):
        result = await self.original.desktop(action, body)
        if action == "poll" and result["state"] == "confirmed":
            token = result["token"]
            try:
                user = await self.accounts.authenticate_token(token)
                await self.repository.approved(UUID(str(user["userId"])))
            except (HTTPException, KnowledgeError, AccountError):
                await self.accounts.logout(token)
                raise denied() from None
        return result


class TrialKnowledgeRights:
    """Bind reader leases and the original file-export transaction to the current actor."""

    def __init__(self, repository, commerce):
        self.repository, self.commerce = repository, commerce
        self.billing = commerce.billing

    async def reader(self, owner):
        who = await self.repository.current()
        if who.actor != owner:
            raise denied()
        return who

    async def member_access_until(self, owner):
        who = await self.reader(owner)
        until = await self.commerce.member_access_until(owner)
        return min(who.deadline, until) if who.monthly and until else None

    async def knowledge_member(self, owner):
        who = await self.reader(owner)
        return who.monthly and await self.commerce.knowledge_member(owner)

    async def file_export(self, owner, *args, **kwargs):
        await self.reader(owner)
        return await self.commerce.file_export(owner, *args, **kwargs)


class TrialRepository(PostgresKnowledgeRepository):
    """The existing publisher writes releases. Consumers can only see the approved projection."""

    def __init__(self, url, scope, provider, *, local):
        super().__init__(url)
        self.local = local
        self.scope = scope
        budget = os.getenv("YHCPOWER_TRIAL_DEEPSEEK_BUDGET")
        if (provider is not None and not local) or (budget and local):
            raise ValueError("Trial replay is local-only and cannot use a staging budget")
        self.provider = TrialDeepSeek(scope, UUID(budget)) if budget else provider
        self.reader = ContextVar("trial_reader", default=None)
        self.offline_snapshot = ContextVar("trial_offline_snapshot", default=False)

    async def approved(self, actor=None, connection=None):
        if connection is None:
            async with self.connection() as db:
                return await self.approved(actor, db)
        row = await connection.fetchrow("""
            SELECT ordinary_user, monthly_user, public_pin, monthly_pin, model_budget, request_limit,
                   floor(extract(epoch from expires_at))::bigint AS deadline
              FROM knowledge_trial.approval
             WHERE enabled AND expires_at > clock_timestamp() AND scope=$1
               AND current_database()=$2 AND current_user='yhcpower_runtime'
               AND NOT has_table_privilege(current_user,'knowledge_trial.approval','INSERT,UPDATE,DELETE,TRUNCATE')
               AND NOT has_table_privilege(current_user,'knowledge_trial.model_attempt','UPDATE,DELETE,TRUNCATE')
        """, self.scope, PREFIX+self.scope.hex)
        if not row:
            raise denied()
        if actor is None:
            return
        if actor not in (row["ordinary_user"], row["monthly_user"]):
            raise denied()
        monthly = actor == row["monthly_user"]
        # Do not let a permanent plan, OEM or a changed account replace a test role.
        plans = await connection.fetch("""
            SELECT e.edition FROM public.product_oem_entitlement e
              JOIN public.product_oem_active_entitlement a USING (organization_id)
             WHERE e.administrator_id=$1 AND (e.monthly_expires_at IS NULL
                                           OR e.monthly_expires_at>clock_timestamp())
        """, actor)
        if [p["edition"] for p in plans] != (["PERSONAL_MONTHLY"] if monthly else []):
            raise denied()
        return Reader(actor, monthly, row["public_pin"], row["monthly_pin"],
                      row["model_budget"], row["request_limit"], row["deadline"])

    async def current(self, db=None):
        previous = self.reader.get()
        if previous is None or previous != await self.approved(previous.actor, db):
            raise denied()
        return previous

    async def publication(self):
        who = await self.current()
        data = await super().publication()
        return visible_publication(data, {"GUEST": who.public_pin, "MEMBER": who.monthly_pin},
                                   who.monthly and not self.offline_snapshot.get())

    def has_budget(self, who):
        return bool(who and who.budget and who.limit and self.provider is not None
                    and self.provider.scope == self.scope and self.provider.budget == who.budget)

    async def budget_available(self, who):
        if not self.has_budget(who):
            return False
        if not self.local:
            self.provider.configuration()
        async with self.connection() as db:
            used = await db.fetchval("""
                SELECT coalesce(max(ordinal),0) FROM knowledge_trial.model_attempt WHERE scope=$1 AND budget=$2
            """, self.scope, who.budget)
        return used < who.limit

    async def preflight(self, request, knowledge):
        from ..ai_models import Chat, collect_citations
        from .service import exact_quote_request
        from pydantic import ValidationError

        length = request.headers.getlist("content-length")
        if (request.headers.get("content-type", "").split(";")[0] != "application/json"
                or len(length) != 1 or not re.fullmatch("[0-9]{1,5}", length[0]) or int(length[0]) > 24000):
            raise denied()
        try:
            body = Chat.model_validate_json(await request.body())
        except ValidationError:
            raise denied() from None
        if (body.task or body.history or body.recent or body.relatedQuestion or body.source
                or not exact_quote_request(body.message) or len(body.message) > 500):
            raise denied()
        who = await self.current()
        rows, _ = await knowledge.search_for_ai(body.message, {}, member=who.monthly, exact=True,
                                                quote_question=body.message)
        rows = collect_citations(rows)
        if len({row["articleId"] for row in rows}) != 1:
            raise denied()
        if not self.has_budget(who):
            raise HTTPException(503, "TRIAL_MODEL_BUDGET_REQUIRED")
        if not await self.budget_available(who):
            raise HTTPException(429, "TRIAL_MODEL_LIMIT")
        request.state.trial_question = body.message
        request.state.trial_rows = {(row["title"], row["text"]) for row in rows}

    async def invoke(self, request, model, messages, tokens):
        import json
        # The isolated provider is supplied by the host. Never load a shared key or fall back.
        if (model != "deepseek-flash" or len(messages) != 2 or tokens > 1400
                or getattr(request.state, "trial_attempted", False)):
            raise denied()
        body = json.loads(messages[1]["content"])
        if (body.get("question") != request.state.trial_question or not body.get("excerpts")
                or any((part["title"], part["text"]) not in request.state.trial_rows for part in body["excerpts"])):
            raise denied()
        request.state.trial_attempted = True
        async with self.connection() as db, db.transaction():
            await db.execute("SELECT pg_advisory_xact_lock(11873, 712)")
            who = await self.current(db)
            if not self.has_budget(who):
                raise denied()
            ordinal = await db.fetchval("""
                INSERT INTO knowledge_trial.model_attempt(scope,budget,actor,ordinal)
                SELECT $1,$2,$3,coalesce(max(ordinal),0)+1 FROM knowledge_trial.model_attempt
                 WHERE scope=$1 AND budget=$2 HAVING coalesce(max(ordinal),0)<$4
                RETURNING ordinal
            """, self.scope, who.budget, who.actor, who.limit)
            if ordinal is None:
                raise HTTPException(429, "TRIAL_MODEL_LIMIT")
        # An uncertain provider result consumes its slot. No unmetered retry.
        return await self.provider.complete(model, messages, tokens, ordinal)

    async def authorize(self, request, accounts, web, product_access):
        if self.local and (request.client is None or request.client.host not in ("127.0.0.1", "::1")):
            raise denied()
        await self.approved()
        path, method = request.url.path, request.method
        pair = method, path
        if (pair in OPEN or method == "GET" and re.fullmatch(r"/auth/wechat/scan/[0-9a-f]{32}", path)
                or web and web.simulate and pair == ("POST", "/api/v2/account/wechat-demo/mobile-action")):
            return None
        if web and (SESSION in request.cookies or pair == ("GET", WEB_LOGIN+"/session")):
            if pair not in READ and pair != ("GET", WEB_LOGIN+"/session"):
                raise denied()
            user = await web.current_user(request)
        else:
            desktop = (method == "GET" and (path == "/api/v2/knowledge/member-articles"
                       or re.fullmatch(r"/api/v2/knowledge/export/[A-Za-z0-9-]{1,64}", path))
                       or method == "POST" and re.fullmatch(
                           r"/api/v2/knowledge/export/[0-9a-f-]{36}/(reserve|settle|cancel)", path))
            if not (desktop or pair in ACCOUNT or pair in READ):
                raise denied()
            user = await accounts.authenticate(request)
            if product_access:
                verified = await product_access.session(request)
                if verified["userId"] != user["userId"]:
                    raise denied()
            if path in (CHAT, CHECK) or request.headers.getlist(ACCOUNT_TOKEN_HEADER):
                if metering_token(request) != accounts.bearer_token(request):
                    raise denied()
        return await self.approved(UUID(str(user["userId"])))

    def install(self, app, knowledge, accounts, web, product_access):
        @app.middleware("http")
        async def boundary(request, call_next):
            try:
                who = await self.authorize(request, accounts, web, product_access)
                token = self.reader.set(who)
                snapshot = self.offline_snapshot.set(
                    request.url.path == "/api/v2/knowledge/snapshot" and SESSION not in request.cookies
                )
                try:
                    if request.url.path == CHAT:
                        await self.preflight(request, knowledge)
                    response = await call_next(request)
                    if who is not None:
                        await self.current()
                finally:
                    self.offline_snapshot.reset(snapshot)
                    self.reader.reset(token)
            except AccountError:
                response = JSONResponse({"detail": "ACCOUNT_SESSION_REQUIRED"}, status_code=401)
            except KnowledgeError:
                response = JSONResponse({"detail": "TRIAL_UNAVAILABLE"}, status_code=503)
            except HTTPException as exc:
                response = JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
            response.headers["Cache-Control"] = "private, no-store"
            return response
