import asyncio
import json

import pytest
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from yhcpower_platform.admin_staff.repository import PostgresStaffRepository
from yhcpower_platform.identity_oem.account_service import AccountService, token_hash
from yhcpower_platform.identity_oem.staging_wechat_login import ADMIN_CHALLENGE_PREFIX, StagingWechatLogin, StagingWechatLoginRepository
from yhcpower_platform.identity_oem.wechat_demo import DemoError
from yhcpower_platform.identity_oem.wechat_identity import WechatIdentity
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings


ORIGIN = "http://admin-production.yhcpower.localhost:18443"
PRODUCT_ORIGIN = "https://product.example.test"
PREFIX = "/api/v2/admin-access"
CLIENT = {"X-YHCPower-Client-Id": "platform-admin"}
ADMIN_ID = "531a9ebc-c42f-4503-920e-f0c5e3604d4a"
APP_ID = "wx0000000000000002"
ADMIN_WECHAT = "synthetic-admin-openid"
ADMIN_LIST = "/api/v2/admin/product-accounts?countryCode=CN"
CATALOG_PREVIEW = "/api/v2/admin/catalog/tou-plans/month-range/preview"


@pytest.mark.parametrize("admin_origin", [ORIGIN, "https://admin.example.com"])
def test_only_configured_wechat_scan_establishes_an_admin_session(tmp_path, monkeypatch, admin_origin):
    async def no_staff(*_):
        return None
    monkeypatch.setattr(PostgresStaffRepository, "person", no_staff)
    monkeypatch.setattr(PostgresStaffRepository, "record", no_staff)
    binding = tmp_path / "operator.json"
    binding.write_text(json.dumps({"appId": APP_ID, "openId": ADMIN_WECHAT}), encoding="utf-8")
    binding.chmod(0o600)
    settings = Settings.from_environment({
        "YHCPOWER_ENVIRONMENT": "production",
        "YHCPOWER_VERSION_MANIFEST": str(tmp_path / "manifest.json"),
        "DATABASE_URL": "postgresql://invalid.invalid/db",
        "YHCPOWER_PRODUCT_WECHAT_OFFICIAL": "true",
        "YHCPOWER_WECHAT_LOGIN_ORIGIN": PRODUCT_ORIGIN,
        "YHCPOWER_WECHAT_LOGIN_CREDENTIALS_DIR": str(tmp_path),
        "YHCPOWER_PLATFORM_ADMIN_ORIGIN": admin_origin,
        "YHCPOWER_PLATFORM_ADMIN_WECHAT_FILE": str(binding),
    })
    sessions = {}
    challenges = {}
    user = {
        "userId": ADMIN_ID, "displayName": "测试管理员", "wechatAppId": APP_ID, "wechatOpenId": ADMIN_WECHAT,
        "issuedAtEpochSeconds": 1800000000, "expiresAtEpochSeconds": 1800604800,
        "expiresAt": (datetime.now(timezone.utc) + timedelta(hours=8)).isoformat(),
    }

    async def call(self, action, body):
        if action == "start":
            challenges[body["id"]] = None
            return {"state": "waiting", "expiresAt": "2032-06-04T20:00:00Z"}
        if action == "cancel":
            return {"state": "used"}
        scanned = challenges[body["id"]]
        if not scanned:
            return {"state": "waiting"}
        sessions[body["tokenHash"]] = {**user, "wechatOpenId": scanned}
        return {"state": "confirmed"}

    async def desktop_session(self, digest, replacement):
        return sessions.get(digest)

    class Accounts:
        async def session(self, digest):
            return sessions.get(digest)

        async def logout(self, digest):
            sessions.pop(digest, None)

        async def public_accounts(self, filters):
            return {"items": [], "total": 0}

    monkeypatch.setattr(StagingWechatLoginRepository, "call", call)
    monkeypatch.setattr(StagingWechatLoginRepository, "desktop_session", desktop_session)
    client = TestClient(create_app(settings=settings, account_service=AccountService(Accounts())), base_url=admin_origin)
    command = {**CLIENT, "Origin": admin_origin}
    entry = client.get("/api/v1/acceptance/entry")
    assert entry.status_code == 200
    assert entry.json()["mode"] == "PLATFORM_ADMIN"
    assert client.post(PREFIX + "/wechat/start", headers={**CLIENT, "Origin": PRODUCT_ORIGIN}).status_code == 403
    assert client.post(PREFIX + "/session", headers=command, json={}).status_code == 405
    assert client.get(ADMIN_LIST, headers=CLIENT).status_code == 401
    if admin_origin.startswith("https://"):
        assert client.get("/api/v2/catalog/geo-grid/options").status_code == 401
    product_token = "b" * 43
    sessions[token_hash(product_token)] = user
    desktop = {"X-YHCPower-Client-Id": "desktop-product", "Authorization": "Bearer " + product_token}
    product = TestClient(client.app, base_url=PRODUCT_ORIGIN)
    assert product.get("/api/v2/account/catalog/read-context?countryCode=CN", headers=desktop).status_code == 200
    assert client.post(CATALOG_PREVIEW, headers={**desktop, "Origin": admin_origin}, json={}).status_code == 401
    product_cookie = {**CLIENT, "Cookie": f"__Host-yhcpower-admin-production={product_token}"}
    assert client.get(ADMIN_LIST, headers=product_cookie).status_code == 401

    def start():
        response = client.post(PREFIX + "/wechat/start", headers=command)
        assert response.status_code == 200
        assert response.json()["qrImage"].startswith("data:image/svg+xml;base64,")
        assert "proof" not in response.json()
        challenge = response.cookies.get("__Host-yhcpower-admin-scan-production")
        assert challenge
        return {**command, "Cookie": f"__Host-yhcpower-admin-scan-production={challenge}"}

    scan = start()
    assert client.post(PREFIX + "/wechat/poll", headers=scan).json()["state"] == "waiting"
    challenges[next(reversed(challenges))] = "synthetic-other-openid"
    assert client.post(PREFIX + "/wechat/poll", headers=scan).status_code == 403
    assert len(sessions) == 1  # only the pre-existing product session
    scan = start()
    challenges[next(reversed(challenges))] = ADMIN_WECHAT
    logged_in = client.post(PREFIX + "/wechat/poll", headers=scan)
    assert logged_in.status_code == 200
    assert logged_in.json()["session"]["userId"] == ADMIN_ID
    assert "wechatOpenId" not in logged_in.text
    cookie = logged_in.cookies.get("__Host-yhcpower-admin-production")
    assert cookie and token_hash(cookie) not in sessions
    cookie_attributes = logged_in.headers["set-cookie"].lower()
    assert all(flag in cookie_attributes for flag in ("secure", "httponly", "samesite=strict", "path=/"))
    browser = {**CLIENT, "Cookie": f"__Host-yhcpower-admin-production={cookie}"}
    assert client.get(PREFIX + "/session", headers=browser).json()["userId"] == ADMIN_ID
    assert client.get(ADMIN_LIST, headers=browser).status_code == 200
    assert client.get(ADMIN_LIST, headers={**browser, "Host": "product.example.test"}).status_code == 403
    write_headers = {**browser, "Origin": admin_origin, "X-CSRF-Token": logged_in.json()["session"]["csrfToken"],
                     "X-YHCPower-Actor-Id": ADMIN_ID}
    assert client.post(CATALOG_PREVIEW, headers=browser, json={}).status_code == 403
    assert client.post(CATALOG_PREVIEW, headers=write_headers, json={}).status_code == 422
    assert client.get("/api/v2/account/session", headers={"Authorization": f"Bearer {cookie}"}).status_code == 401
    assert client.delete(PREFIX + "/session", headers=write_headers).status_code == 204
    assert client.get(ADMIN_LIST, headers=browser).status_code == 401


def test_admin_oauth_rejects_other_identity_before_binding_and_uses_explicit_mobile_confirmation():
    class Repository:
        actions = []

        async def call(self, action, body):
            self.actions.append(action)
            if action == "follow-status":
                return {"appId": APP_ID, "openId": ADMIN_WECHAT, "unionId": None}
            return {"state": "confirmed"}

    class Identity:
        open_id = "synthetic-other-openid"

        def official_account_identity(self, code):
            return WechatIdentity(APP_ID, self.open_id, None)

    async def run():
        repository, identity = Repository(), Identity()
        login = StagingWechatLogin(repository, identity=identity,
                                   admin_identity=WechatIdentity(APP_ID, ADMIN_WECHAT, None))
        challenge = ADMIN_CHALLENGE_PREFIX + "b" * 24
        state, browser = challenge + "c" * 32, "d" * 43
        with pytest.raises(DemoError, match="ADMIN_WECHAT_IDENTITY_DENIED"):
            await login.exchange("synthetic-code", state, browser)
        assert repository.actions == ["exchange"]
        identity.open_id = ADMIN_WECHAT
        assert await login.exchange("synthetic-code", state, browser) == (challenge, "admin-confirm")
        with pytest.raises(DemoError, match="ADMIN_WECHAT_IDENTITY_DENIED"):
            await login.mobile(challenge, browser, {"action": "send", "phone": "19900000000"})
        assert await login.mobile(challenge, browser, {"action": "admin-confirm"}) == {"state": "confirmed"}
        assert repository.actions == ["exchange", "exchange", "identity", "follow-status", "confirm-followed"]
        for identifier, digest in ((challenge, None), ("a" * 32, token_hash)):
            with pytest.raises(DemoError, match="WECHAT_LOGIN_SESSION"):
                await login.desktop("poll", {"challengeId": identifier, "proof": "e" * 43}, session_digest=digest)
        assert repository.actions[-1] == "confirm-followed"

    asyncio.run(run())


def test_staging_https_admin_uses_separate_mobile_routes(tmp_path, monkeypatch):
    origin = "https://staging.example.com"
    binding = tmp_path / "operator.json"
    binding.write_text(json.dumps({"appId": APP_ID, "openId": ADMIN_WECHAT}), encoding="utf-8")
    binding.chmod(0o600)
    settings = Settings(environment="staging", version_manifest_path=tmp_path / "manifest.json",
                        database_url="postgresql://invalid.invalid/db", product_wechat_official=True,
                        wechat_login_origin=origin, wechat_login_credentials_dir=tmp_path,
                        platform_admin_origin=origin, platform_admin_wechat_file=binding)
    admin_id = ADMIN_CHALLENGE_PREFIX + "b" * 24
    normal_id = "a" * 32
    callbacks = []

    class Identity:
        def configured(self, provider):
            return True

        def official_account_authorization(self, callback, state):
            callbacks.append(callback)
            return "https://example.test/oauth"

    async def call(self, action, body):
        return {"state": "scanned"}

    from yhcpower_platform.identity_oem.wechat_identity import WechatIdentityClient
    monkeypatch.setattr(WechatIdentityClient, "from_staging_credentials", lambda *a, **k: Identity())
    monkeypatch.setattr(StagingWechatLoginRepository, "call", call)
    client = TestClient(create_app(settings=settings), base_url=origin, follow_redirects=False)
    assert client.get("/api/v1/acceptance/entry").json()["environment"] == "staging"
    assert client.get(ADMIN_LIST, headers=CLIENT).status_code == 401
    assert client.get("/api/v2/catalog/geo-grid/options?countryCode=CN").status_code == 401
    assert client.get("/api/v2/system/update-settings").status_code == 401
    scan_headers = {"User-Agent": "MicroMessenger"}
    assert client.get(f"/auth/wechat/scan/{normal_id}", headers=scan_headers).status_code == 302
    assert client.get(f"/admin/auth/wechat/scan/{admin_id}", headers=scan_headers).status_code == 302
    assert client.get(f"/admin/auth/wechat/scan/{normal_id}", headers=scan_headers).status_code == 404
    assert client.get(f"/auth/wechat/scan/{admin_id}", headers=scan_headers).status_code == 404
    assert callbacks == [origin + "/auth/wechat/callback", origin + "/admin/auth/wechat/callback"]
