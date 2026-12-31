import re
from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from yhcpower_platform.identity_oem.account_service import AccountError, AccountService, token_hash
from yhcpower_platform.identity_oem.product_web_login import WebLogin
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings

WEB = "https://localhost:18445"
PREFIX = "/api/v2/account/web-login"
TOKEN = "a" * 43
QR = "data:image/svg+xml;base64,AAAA"
USER = {"userId": "00000000-0000-4000-8000-000000000001", "displayName": "网页用户",
        "expiresAt": "2032-06-04T20:00:00Z"}


class AccountRepository:
    def __init__(self):
        self.sessions = {}

    async def session(self, digest):
        return self.sessions.get(digest)

    async def logout(self, digest):
        self.sessions.pop(digest, None)

    async def rename(self, digest, display_name):
        session = self.sessions.get(digest)
        if session is None:
            return None
        for key, account in self.sessions.items():
            if account["userId"] == session["userId"]:
                self.sessions[key] = {**account, "displayName": display_name}
        return self.sessions[digest]


class ScanProvider:
    def __init__(self, accounts):
        self.accounts = accounts
        self.remaining = 60
        self.scans = 0

    async def start(self):
        self.scans += 1
        expires = datetime.now(timezone.utc) + timedelta(seconds=self.remaining)
        return {"challengeId": "b" * 32, "proof": "p" * 43, "qrImage": QR, "expiresAt": expires.isoformat()}

    async def desktop(self, action, proof):
        assert proof == {"challengeId": "b" * 32, "proof": "p" * 43}
        if action == "cancel":
            return {"state": "expired"}
        self.accounts.sessions[token_hash(TOKEN)] = USER
        return {"state": "confirmed", "token": TOKEN}


def client_for(tmp_path):
    accounts = AccountRepository()
    provider = ScanProvider(accounts)
    settings = Settings(environment="dev", version_manifest_path=tmp_path / "version.json",
                        database_url="postgresql://local/test", product_web_origin=WEB)
    app = create_app(settings=settings, account_service=AccountService(accounts), web_scan_provider=provider)
    return TestClient(app, base_url=WEB), accounts, provider


def test_workspace_session_refresh_expiry_and_logout(tmp_path):
    client, accounts, provider = client_for(tmp_path)
    origin = {"Origin": WEB}
    assert client.get("/login").status_code == 200
    for path in ("/", "/workspace"):
        home = client.get(path, follow_redirects=False)
        assert home.status_code == 200
        assert "用户账户" in home.text and "项目库" in home.text
    assert client.get("/workspace/brand.png").headers["content-type"] == "image/png"
    assert client.get(PREFIX + "/session").status_code == 401
    assert client.post("/api/v2/ai/chat", headers=origin, json={"message": "介绍储能"}).status_code == 401
    assert "frame-ancestors 'self'" in client.get("/login?inline=1").headers["content-security-policy"]
    assert "frame-ancestors 'none'" in client.get("/login").headers["content-security-policy"]
    assert client.post(PREFIX + "/start", headers={"Origin": "https://wrong.invalid"}).status_code == 403
    start = client.post(PREFIX + "/start", headers=origin)
    assert start.status_code == 200 and start.json()["qrImage"] == QR
    assert "proof" not in start.json() and "challengeId" not in start.json()
    assert "HttpOnly" in start.headers["set-cookie"]
    poll = client.post(PREFIX + "/poll", headers=origin)
    assert poll.json() == {"state": "confirmed", "user": USER}
    assert TOKEN not in poll.text
    assert any(all(part in v for part in ("__Host-yhcpower-web=", "Secure", "HttpOnly", "SameSite=strict"))
               and "Domain=" not in v for v in poll.headers.get_list("set-cookie"))
    for _ in range(2):
        assert "分时电价" in client.get("/workspace").text
        assert client.get(PREFIX + "/session").json() == USER

    workspace = client.get("/workspace").text
    assert all(label in workspace for label in ("用户账户", "项目库", "电价查询", "知识库", "产品库"))
    assert client.get("/api/v2/ai/status").status_code == 200
    assert client.post("/api/v2/ai/chat", headers={**origin, "x-yhc-consumption-session": TOKEN},
                       json={"message": "介绍储能"}).status_code == 403

    # A web session reaches only the allowlisted consumer path. The incomplete
    # query fails its normal validation after authentication, with no DB read.
    url = "/api/v2/catalog/proxy-tariffs/current"
    assert client.get(url + "?countryCode=CN").status_code == 422
    assert client.get("/api/v2/admin/catalog/storage-revenue-references").status_code == 404
    assert client.get("/api/v2/catalog/geo-grid/options?countryCode=VN").status_code == 403
    assert client.get("/api/v2/catalog/geo-grid/options?countryCode=CN", headers={"Authorization": "Bearer other"}).status_code == 403
    assert client.delete(PREFIX + "/session", headers={"Origin": "https://wrong.invalid"}).status_code == 403
    assert client.delete(PREFIX + "/session", headers=origin).status_code == 204
    assert not accounts.sessions and client.get(PREFIX + "/session").status_code == 401
    assert client.get(url + "?countryCode=CN").status_code == 401

    assert client.post(PREFIX + "/start", headers=origin).status_code == 200
    assert client.post(PREFIX + "/poll", headers=origin).json()["state"] == "confirmed"
    accounts.sessions.clear()
    assert client.get(PREFIX + "/session").status_code == 401
    assert client.get("/workspace", follow_redirects=False).status_code == 200


def test_web_account_payment_reuses_the_authenticated_owner(tmp_path, monkeypatch):
    from yhcpower_platform.identity_oem.product_commerce import ProductCommerce

    owner = UUID(USER["userId"])
    now = datetime.now(timezone.utc)
    order_id = UUID("00000000-0000-4000-8000-000000000002")
    calls = []

    async def overview(self, user_id, **contract):
        assert user_id == owner
        assert contract == dict(include_monthly=True, modern=True, web_checkout=False, include_funds=True)
        return {"balance": 39000, "grants": [], "funds": {"prepaidFen": 1250}}

    async def create(self, user_id, sku, **options):
        assert user_id == owner and sku == "CASH-5000" and options["channel"] == "WECHAT"
        assert options["include_funds"] is True
        calls.append(sku)
        return dict(order_id=order_id, sku=sku, kind="CASH_TOPUP", amount_fen=5000,
                    points=0, oem_bonus_points=0, state="WAITING", channel="WECHAT",
                    created_at=now, expires_at=now + timedelta(minutes=15), paid_at=None)

    async def refresh(self, user_id, identity):
        assert user_id == owner and identity == order_id
        return {**await create(self, user_id, "CASH-5000", channel="WECHAT", include_funds=True),
                "state": "FULFILLED", "paid_at": now}

    monkeypatch.setattr(ProductCommerce, "overview", overview)
    monkeypatch.setattr(ProductCommerce, "create", create)
    monkeypatch.setattr(ProductCommerce, "refresh", refresh)
    client, accounts, _ = client_for(tmp_path)
    path = "/api/v2/account/payment"
    headers = {"Origin": WEB, "x-yhc-oem-contract": "2", "x-yhc-payment-contract": "2",
               "x-yhc-account-funds-contract": "1"}
    body = {"sku": "CASH-5000", "channel": "WECHAT"}
    assert client.get(path, headers=headers).status_code == 401
    assert client.post(path + "/orders", headers=headers, json=body).status_code == 401
    assert client.post(PREFIX + "/start", headers=headers).status_code == 200
    assert client.post(PREFIX + "/poll", headers=headers).status_code == 200
    result = client.get(path, headers=headers)
    assert result.headers["cache-control"] == "no-store"
    assert result.json()["funds"]["prepaidFen"] == 1250 and result.json()["balance"] == 39000
    for origin in (None, "https://wrong.invalid"):
        rejected = {key: value for key, value in headers.items() if key != "Origin"}
        if origin:
            rejected["Origin"] = origin
        assert client.post(path + "/orders", headers=rejected, json=body).status_code == 403
    assert client.post(path + "/promotion-link", headers=headers).status_code == 404
    assert client.post(path + f"/orders/{order_id}/open", headers=headers).status_code == 404
    assert calls == []
    assert client.post(path + "/orders", headers=headers, json=body).json()["state"] == "WAITING"
    result = client.post(path + f"/orders/{order_id}/check", headers=headers)
    assert result.status_code == 200 and result.json()["state"] == "FULFILLED"
    accounts.sessions.clear()
    assert client.get(path, headers=headers).status_code == 401


def test_scan_expiry_allows_a_fresh_challenge(tmp_path, monkeypatch):
    client, _, provider = client_for(tmp_path)
    origin = {"Origin": WEB}
    assert client.post(PREFIX + "/start", headers=origin).status_code == 200
    from yhcpower_platform.identity_oem import product_web_login
    current = product_web_login.monotonic()
    monkeypatch.setattr(product_web_login, "monotonic", lambda: current + 61)
    assert client.post(PREFIX + "/poll", headers=origin).json() == {"state": "expired"}
    assert client.post(PREFIX + "/start", headers=origin).status_code == 200
    assert provider.scans == 2
    assert client.post(PREFIX + "/poll", headers=origin).json()["state"] == "confirmed"


def test_production_workspace_reads_explicit_ai_settings(tmp_path, monkeypatch):
    from yhcpower_platform import ai_models

    tmp_path.chmod(0o700)
    settings_file = tmp_path / "ai-models.json"
    settings_file.write_text(
        '{"chatEnabled":true,"deepseek":{"apiKey":"synthetic-production-key"}}',
        encoding="utf-8",
    )
    settings_file.chmod(0o600)
    monkeypatch.setenv("YHCPOWER_AI_SETTINGS_FILE", str(settings_file))

    async def complete(url, key, payload):
        assert key == "synthetic-production-key"
        assert payload["model"] == "deepseek-flash"
        return '{"kind":"ANSWER","text":"储能系统可以转移用电时段。","citations":[]}'

    monkeypatch.setattr(ai_models, "complete", complete)
    site = "https://yhcpower.com"
    accounts = AccountRepository()
    provider = ScanProvider(accounts)
    settings = Settings(
        environment="production",
        version_manifest_path=tmp_path / "version.json",
        database_url="postgresql://local/test",
        product_wechat_official=True,
        wechat_login_origin=site,
        wechat_login_credentials_dir=tmp_path,
        product_web_origin=site,
    )
    client = TestClient(
        create_app(settings=settings, account_service=AccountService(accounts), web_scan_provider=provider),
        base_url=site,
    )
    origin = {"Origin": site}
    message = {"message": "储能系统有什么用途？"}
    assert client.post("/api/v2/ai/chat", headers=origin, json=message).status_code in (401, 403)
    assert client.post(PREFIX + "/start", headers=origin).status_code == 200
    assert client.post(PREFIX + "/poll", headers=origin).json()["state"] == "confirmed"
    assert client.get("/api/v2/ai/status").json() == {"chat": True, "image": False, "pdf": False, "bill": False}
    response = client.post("/api/v2/ai/chat", headers=origin, json=message)
    assert response.status_code == 200
    assert response.json()["text"] == "储能系统可以转移用电时段。"
    assert "synthetic-production-key" not in response.text


def test_mini_program_and_qr_reach_same_account(tmp_path):
    from yhcpower_platform.identity_oem.wechat_identity import WechatIdentity

    browser, accounts, provider = client_for(tmp_path)
    verified = WechatIdentity("wx0000000000000001", "mini-example", "known-union")

    def exchange(code):
        assert code == "valid-code"
        return verified

    async def mini_session(identity, digest, verified_digest):
        assert identity == verified and verified_digest is None
        accounts.sessions[digest] = USER
        return USER

    accounts.create_wechat_session = mini_session
    settings = Settings(environment="dev", version_manifest_path=tmp_path / "version.json",
                        database_url="postgresql://local/test", product_web_origin=WEB)
    mini = TestClient(create_app(settings=settings, account_service=AccountService(accounts),
                                 web_mini_exchange=exchange), base_url=WEB)
    origin = {"Origin": WEB}
    browser.post(PREFIX + "/start", headers=origin)
    browser.post(PREFIX + "/poll", headers=origin)
    issue = mini.post(PREFIX + "/mini/start", json={"code": "valid-code"})
    assert issue.status_code == 200 and issue.headers["cache-control"] == "no-store"
    link = issue.json()["url"]
    assert link.startswith(WEB + "/mini-login#") and "mini-example" not in link
    ticket = {"ticket": link.split("#", 1)[1]}
    assert mini.post(PREFIX + "/mini/session", headers={"Origin": "https://other.invalid"}, json=ticket).status_code == 403
    assert mini.post(PREFIX + "/mini/session", headers=origin, json=ticket).json() == {"state": "confirmed"}
    assert mini.get(PREFIX + "/session").json() == browser.get(PREFIX + "/session").json() == USER
    path = PREFIX + "/session"
    desktop_token = "d" * 43
    accounts.sessions[token_hash(desktop_token)] = {**USER, "loginName": "internal-login"}
    desktop = TestClient(create_app(settings=Settings(environment="dev", version_manifest_path=tmp_path / "version.json"),
                                    account_service=AccountService(accounts)))
    desktop_headers = {"Authorization": f"Bearer {desktop_token}"}
    desktop_path = "/api/v2/account/session"
    assert desktop.patch(desktop_path, json={"displayName": "未登录"}).status_code == 401
    assert mini.patch(path, json={"displayName": "缺少来源"}).status_code == 403
    assert mini.patch(path, headers=origin, json={"displayName": "   "}).status_code == 422
    assert browser.patch(path, headers=origin, json={"displayName": "尝试指定账号", "userId": USER["userId"]}).status_code == 422
    response = mini.patch(path, headers=origin, json={"displayName": "  小程序改名  "})
    assert response.json() == {**USER, "displayName": "小程序改名"}
    assert response.headers["cache-control"] == "no-store"
    assert browser.get(path).json()["displayName"] == "小程序改名"
    assert desktop.get(desktop_path, headers=desktop_headers).json()["displayName"] == "小程序改名"
    assert browser.patch(path, headers=origin, json={"displayName": "网页改名"}).status_code == 200
    assert mini.get(path).json()["displayName"] == "网页改名"
    assert desktop.patch(desktop_path, headers=desktop_headers, json={"displayName": "桌面改名"}).json()["displayName"] == "桌面改名"
    assert mini.get(path).json()["displayName"] == browser.get(path).json()["displayName"] == "桌面改名"
    assert mini.post(PREFIX + "/mini/session", headers=origin, json=ticket).status_code == 401
    assert mini.delete(PREFIX + "/session", headers=origin).status_code == 204
    assert mini.get(PREFIX + "/session").status_code == 401
    assert browser.get(PREFIX + "/session").status_code == 200


def test_unmatched_mini_identity_requires_explicit_verified_link(tmp_path):
    from yhcpower_platform.identity_oem.wechat_identity import WechatIdentity

    _, accounts, provider = client_for(tmp_path)
    identity = WechatIdentity("wx0000000000000001", "mini-unknown", None)

    async def issue(candidate, digest, proof):
        assert candidate == identity
        if proof is None:
            return None
        assert proof == token_hash(TOKEN)
        accounts.sessions[digest] = USER
        return USER

    accounts.create_wechat_session = issue
    settings = Settings(environment="dev", version_manifest_path=tmp_path / "version.json",
                        database_url="postgresql://local/test", product_web_origin=WEB)
    client = TestClient(create_app(settings=settings, account_service=AccountService(accounts),
                                   web_scan_provider=provider, web_mini_exchange=lambda code: identity), base_url=WEB)
    origin = {"Origin": WEB}
    response = client.post(PREFIX + "/mini/start", json={"code": "valid-code"})
    ticket = {"ticket": response.json()["url"].split("#")[1]}
    assert client.post(PREFIX + "/mini/session", headers=origin, json=ticket).json() == {"state": "link-required"}
    assert client.post(PREFIX + "/mini/session", headers=origin, json={**ticket, "link": True}).status_code == 401
    client.post(PREFIX + "/start", headers=origin)
    client.post(PREFIX + "/poll", headers=origin)
    assert client.post(PREFIX + "/mini/session", headers=origin, json={**ticket, "link": True}).json() == {"state": "confirmed"}
    assert token_hash(TOKEN) not in accounts.sessions


def test_production_web_login_keeps_public_and_admin_origins_separate():
    web_origin = "https://yhcpower.com"
    origin = {"Origin": web_origin}
    accounts = AccountRepository()
    app = FastAPI()
    app.include_router(WebLogin(ScanProvider(accounts), AccountService(accounts), web_origin).router())
    client = TestClient(app, base_url=web_origin)

    assert client.get("/workspace").status_code == 200
    assert client.get(PREFIX + "/session").status_code == 401
    assert client.post(PREFIX + "/start", headers={"Origin": "https://login.yhcpower.com"}).status_code == 403
    assert client.post(PREFIX + "/start", headers={**origin, "Host": "admin.example.com"}).status_code == 403

    start = client.post(PREFIX + "/start", headers=origin)
    assert start.json() == {"qrImage": QR, "expiresAt": start.json()["expiresAt"]}
    poll = client.post(PREFIX + "/poll", headers=origin)
    assert poll.json() == {"state": "confirmed", "user": USER}
    assert TOKEN not in poll.text
    assert any(all(part in cookie for part in ("__Host-yhcpower-web=", "Secure", "HttpOnly", "SameSite=strict"))
               and "Domain=" not in cookie for cookie in poll.headers.get_list("set-cookie"))
    assert client.get(PREFIX + "/session").json() == USER
    assert client.delete(PREFIX + "/session", headers=origin).status_code == 204
    assert client.get(PREFIX + "/session").status_code == 401


def test_mini_phone_verification_binds_a_linked_owner_without_returning_the_number():
    recorded = []
    exchanged = []

    class LinkedAccounts:
        def throttle(self, key):
            assert key.startswith("mini-phone:")

        async def mini_phone_owner(self, identity):
            if identity != "linked":
                raise AccountError("MINI_PHONE_LINK_REQUIRED", 409)
            return USER["userId"]

        async def record_mini_phone(self, owner, phone):
            recorded.append((owner, phone))

    def exchange_phone(code):
        exchanged.append(code)
        return "13900000000"

    app = FastAPI()
    app.include_router(WebLogin(
        None, LinkedAccounts(), WEB, mini_exchange=lambda code: code, mini_phone_exchange=exchange_phone,
    ).router())
    client = TestClient(app, base_url=WEB)
    path = PREFIX + "/mini/verify-phone"
    assert client.post(path, json={"code": "unlinked", "phoneCode": "one-use"}).status_code == 409
    assert not exchanged
    assert client.post(path, headers={"Origin": "https://wrong.example"},
                       json={"code": "linked", "phoneCode": "one-use"}).status_code == 403
    result = client.post(path, json={"code": "linked", "phoneCode": "one-use"})
    assert result.json() == {"verified": True}
    assert exchanged == ["one-use"] and recorded == [(USER["userId"], "13900000000")]


def test_staging_enables_mini_phone_without_enabling_account_funds(tmp_path, monkeypatch):
    from yhcpower_platform.identity_oem import wechat_identity

    monkeypatch.delenv("YHCPOWER_ENABLE_ACCOUNT_FUNDS", raising=False)
    app_id = "wx0000000000000001"
    site = "https://staging.example.com"
    phone = "13900000000"
    identity = wechat_identity.WechatIdentity(app_id, "mini-example", "known-union")
    accounts = AccountRepository()
    recorded = []

    async def resolve(candidate):
        assert candidate == identity
        return UUID(USER["userId"])

    async def record(owner, number):
        recorded.append((owner, number))
        return True

    def credential(directory, provider):
        assert directory == tmp_path and provider == "mini-program"
        return app_id, "synthetic-secret"

    def wechat_request(path, *, query=None, body=None, timeout=12):
        if path == "/sns/jscode2session":
            assert query["js_code"] == "login-code"
            return {"openid": identity.open_id, "unionid": identity.union_id, "session_key": "example-key"}
        if path == "/cgi-bin/stable_token":
            assert body["appid"] == app_id
            return {"access_token": "example-token"}
        assert path == "/wxa/business/getuserphonenumber"
        assert body == {"code": "phone-code"}
        return {"phone_info": {"countryCode": "86", "purePhoneNumber": phone, "watermark": {"appid": app_id}}}

    accounts.resolve_wechat_identity = resolve
    accounts.record_verified_phone = record
    monkeypatch.setattr(wechat_identity, "_staging_credential", credential)
    monkeypatch.setattr(wechat_identity, "_request", wechat_request)
    settings = Settings(environment="staging", version_manifest_path=tmp_path / "version.json",
                        product_wechat_official=True, database_url="postgresql://local/test",
                        product_web_origin=site, wechat_login_origin=site, wechat_login_credentials_dir=tmp_path)
    client = TestClient(create_app(settings=settings, account_service=AccountService(accounts)), base_url=site)
    result = client.post(PREFIX + "/mini/verify-phone", json={"code": "login-code", "phoneCode": "phone-code"})
    assert result.status_code == 200
    assert result.json() == {"verified": True}
    assert recorded == [(UUID(USER["userId"]), phone)]
    # The team of the mini program is there and asks WeChat who holds the phone; this site has no mini program sign-in.
    assert client.post(PREFIX + "/mini/team", json={"code": "login-code", "action": "read"}).json() == {"detail": "MINI_LOGIN_UNAVAILABLE"}
    assert client.post(PREFIX + "/mini/build", json={"code": "login-code"}).json() == {"detail": "MINI_LOGIN_UNAVAILABLE"}
    assert client.get(PREFIX + "/mini/build").json() == {"detail": "ACCOUNT_SIGN_IN_REQUIRED"}

    def no_credentials(directory, provider):
        raise wechat_identity.WechatIdentityError("WECHAT_MINI_PROGRAM_NOT_CONFIGURED")

    monkeypatch.setattr(wechat_identity, "_staging_credential", no_credentials)
    unavailable = client.post(PREFIX + "/mini/verify-phone", json={"code": "login-code", "phoneCode": "phone-code"})
    assert unavailable.status_code == 503
    assert unavailable.json() == {"detail": "MINI_PHONE_UNAVAILABLE"}
    assert recorded == [(UUID(USER["userId"]), phone)]


def test_workspace_has_no_assistant_and_keeps_its_security_policy(tmp_path):
    client, _, _ = client_for(tmp_path)
    response = client.get("/workspace")
    assert response.status_code == 200
    assert "/models3d/library.json" in response.text
    # The mini program shows this page, and WeChat requires a filing for AI features.
    assert not re.search(r"/api/v2/ai/|web-login/voice|人工智能|\bAI\b(?!/)", response.text)
    assert "登录后继续" in response.text
    assert "低于 1,000 点" not in response.text
    policy = response.headers["content-security-policy"]
    assert "connect-src 'self'" in policy and "'unsafe-inline'" not in policy
    assert "frame-ancestors 'none'" in policy


def test_knowledge_pictures_and_lessons_reach_the_browser_edition():
    web = WebLogin(None, AccountService(AccountRepository()), WEB)

    def allowed(path, method="GET", host=WEB.removeprefix("https://")):
        return web.local_request_allowed(Request({"type": "http", "method": method, "path": path, "query_string": b"",
                                                  "headers": [(b"host", host.encode())]}))
    for name in ("assets/thumbs/system-sg-series-system-landscape.jpg", "assets/covers/pv-guide-landscape.jpg",
                 "demos/00-getting-started.html", "runtime/runtime.js", "runtime/runtime.css"):
        assert allowed("/knowledge-v2/" + name)
        assert not allowed("/knowledge-v2/" + name, method="POST")
        assert not allowed("/knowledge-v2/" + name, host="other.invalid")
    for name in ("../secret.txt", "release-map.json", "assets/thumbs/a.png", "runtime/runtime.js.map"):
        assert not allowed("/knowledge-v2/" + name)


def test_the_web_edition_reaches_its_own_team():
    from starlette.requests import Request
    web = WebLogin(None, None, WEB)

    def allowed(method, path):
        return web.local_request_allowed(Request({"type": "http", "method": method, "path": path, "query_string": b"",
                                                  "headers": [(b"host", WEB.removeprefix("https://").encode())]}))
    key = "00000000-0000-4000-8000-000000000001"
    for call in (("GET", ""), ("POST", ""), ("PUT", ""), ("DELETE", ""), ("POST", "/invites"), ("POST", "/join"),
                 ("DELETE", "/invites/" + key), ("PUT", "/members/" + key), ("DELETE", "/members/" + key)):
        assert allowed(call[0], "/api/v2/team" + call[1]), call
    assert not allowed("GET", "/api/v2/team/invites") and not allowed("GET", "/api/v2/admin/teams") and not allowed("POST", "/api/v2/teams")


def test_the_web_edition_reaches_its_own_projects():
    from starlette.requests import Request
    web = WebLogin(None, None, WEB)

    def allowed(method, tail):
        return web.local_request_allowed(Request({"type": "http", "method": method, "path": "/api/v2/account/projects" + tail, "query_string": b"",
                                                  "headers": [(b"host", WEB.removeprefix("https://").encode())]}))
    key = "/00000000-0000-4000-8000-000000000001"
    for call in (("GET", ""), ("POST", ""), ("PUT", key), ("POST", key + "/stages"), ("PUT", key + "/retired"), ("DELETE", key + "/retired"), ("POST", key + "/transfer"), ("DELETE", key + "/transfer"), ("POST", "/transfer/look"), ("POST", "/transfer/accept")):
        assert allowed(*call), call
    for call in (("DELETE", ""), ("PUT", ""), ("GET", key), ("DELETE", key), ("GET", key + "/stages"), ("PUT", key + "/stages"), ("POST", "/x/stages"), ("GET", "s"), ("GET", key + "/transfer"), ("POST", "/transfer/other")):
        assert not allowed(*call), call


KEY_OF_ENTRY = "0" * 8 + "-0000-4000-8000-" + "0" * 12
UPKEEP = (("GET", ""), ("GET", f"/devices/{KEY_OF_ENTRY}"), *((method, f"/{entry}{tail}") for entry in ("devices", "dates") for method, tail in (
    ("POST", ""), ("PUT", f"/{KEY_OF_ENTRY}"), ("PUT", f"/{KEY_OF_ENTRY}/handled"), ("DELETE", f"/{KEY_OF_ENTRY}"))))


def test_the_web_edition_reaches_the_building_record():
    from starlette.requests import Request
    web = WebLogin(None, None, WEB)

    def allowed(method, path):
        return web.local_request_allowed(Request({"type": "http", "method": method, "path": path, "query_string": b"",
                                                  "headers": [(b"host", WEB.removeprefix("https://").encode())]}))
    key = "00000000-0000-4000-8000-000000000001"
    base, templates = f"/api/v2/account/projects/{key}/build", "/api/v2/account/build-templates"
    mini = PREFIX + "/mini/build"
    here = f"{mini}/{key}/build"
    for call in (("GET", base), ("POST", base), ("POST", base + "/steps"), ("PUT", f"{base}/steps/{key}"), ("POST", f"{base}/steps/{key}/files"), ("GET", f"{base}/files/{key}"),
                 ("DELETE", f"{base}/files/{key}"), ("GET", templates), ("POST", templates), ("PUT", f"{templates}/{key}"), ("DELETE", f"{templates}/{key}"),
                 ("GET", f"/api/v2/account/projects/{key}/orders"), ("POST", f"/api/v2/account/projects/{key}/orders"), ("GET", f"/api/v2/account/projects/{key}/orders/{key}"),
                 *((method, f"/api/v2/account/projects/{key}/upkeep{tail}") for method, tail in UPKEEP),
                 ("PUT", f"/api/v2/account/projects/{key}/orders/{key}"), ("GET", f"{mini}/{key}/orders/{key}"),
                 ("POST", mini), ("GET", mini), ("GET", here), ("PUT", f"{here}/steps/{key}"), ("POST", f"{here}/steps/{key}/files"), ("GET", f"{here}/files/{key}"), ("DELETE", f"{here}/files/{key}")):
        assert allowed(*call), call
    for call in (("DELETE", base), ("GET", base + "/steps"), ("DELETE", f"{base}/steps/{key}"), ("PUT", f"{base}/files/{key}"), ("GET", f"{templates}/{key}"), ("GET", "/api/v2/admin/build-templates"),
                 ("POST", here), ("POST", f"{here}/steps"), ("DELETE", mini), ("DELETE", f"/api/v2/account/projects/{key}/orders/{key}"), ("DELETE", f"/api/v2/account/projects/{key}/upkeep"), ("GET", f"/api/v2/account/projects/{key}/upkeep/dates/{key}"), ("POST", f"/api/v2/account/projects/{key}/upkeep/others"), ("GET", f"{mini}/{key}/orders"), ("PUT", f"{mini}/{key}/orders/{key}")):
        assert not allowed(*call), call


def test_a_leftover_web_session_never_answers_for_the_admin_on_the_same_address():
    web = WebLogin(None, None, WEB)

    def request(path, *headers):
        return Request({"type": "http", "method": "GET", "path": path, "query_string": b"", "headers": [
            (b"host", b"localhost:18445"), (b"cookie", f"__Host-yhcpower-web={TOKEN}".encode()), *headers]})

    admin = (b"x-yhcpower-client-id", b"platform-admin")
    catalog, payment = "/api/v2/catalog/geo-grid/options", "/api/v2/account/payments"
    assert web.is_catalog_request(request(catalog)) and web.is_payment_request(request(payment))
    assert not web.is_catalog_request(request(catalog, admin))
    assert not web.is_payment_request(request(payment, admin))


def test_sign_in_limit_counts_each_person_behind_the_gateway(tmp_path, monkeypatch):
    monkeypatch.setenv("YHCPOWER_TRUSTED_PROXY", "1")
    client, *_ = client_for(tmp_path)

    def start(address):
        return client.post(PREFIX + "/start", headers={"Origin": WEB, "X-Forwarded-For": address}).status_code

    assert [start("203.0.113.1") for _ in range(21)] == [200] * 20 + [429]
    assert start("203.0.113.2") == 200
