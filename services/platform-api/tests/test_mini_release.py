"""The production site signs in through the released mini program. Offline, synthetic WeChat exchange."""
import json
import time
from datetime import datetime, timezone
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from yhcpower_platform.identity_oem import wechat_identity as wx
from yhcpower_platform.identity_oem.account_service import AccountService
from yhcpower_platform.identity_oem.staging_wechat_login import (
    ADMIN_CHALLENGE_PREFIX, MINI_APP, StagingWechatLogin, StagingWechatLoginRepository, invite_code)
from yhcpower_platform.identity_oem.wechat_identity import WechatIdentity, WechatIdentityClient
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings

WEB, ADMIN = "https://yhcpower.com", "https://admin.example.com"
OPERATOR = "operator-open"
LOGIN = "/api/v2/account/web-login"
ACCESS = "/api/v2/admin-access/wechat"
QR = "data:image/png;base64,iVBORw0KGgo="


class Site:
    version = "release"

    def __init__(self, tmp_path, monkeypatch, admin_app=MINI_APP):
        self.scans, self.sessions, self.calls, self.who = {}, {}, [], WechatIdentity(MINI_APP, OPERATOR, "union")
        binding = tmp_path / "operator.json"
        binding.write_text(json.dumps({"appId": admin_app, "openId": OPERATOR}), encoding="utf-8")
        binding.chmod(0o600)
        monkeypatch.setenv("YHCPOWER_PRODUCTION_MINI_PRODUCT", "1")
        monkeypatch.setattr(WechatIdentityClient, "mini_login_qr", lambda client, scene: self.qr(client, scene))
        monkeypatch.setattr(WechatIdentityClient, "mini_program_identity", lambda client, code: self.who)
        monkeypatch.setattr(StagingWechatLoginRepository, "call", lambda _, action, body: self.call(action, body))
        settings = Settings(
            environment="production", version_manifest_path=tmp_path / "manifest.json",
            database_url="postgresql://invalid.invalid/db", product_wechat_official=True, product_web_origin=WEB,
            wechat_login_origin="https://auth.example.test", wechat_login_credentials_dir=tmp_path,
            platform_admin_origin=ADMIN, platform_admin_wechat_file=binding)

        class Accounts:
            async def logout(_, digest):
                self.sessions.pop(digest, None)

        app = create_app(settings=settings, account_service=AccountService(Accounts()))
        self.web = TestClient(app, base_url=WEB, headers={"Origin": WEB})
        self.admin = TestClient(app, base_url=ADMIN, headers={"Origin": ADMIN, "X-YHCPower-Client-Id": "platform-admin"})

    def qr(self, client, scene):
        assert client._mini_version == self.version
        return QR

    async def call(self, action, body):
        self.calls.append(action)
        assert "unionId" not in body
        if action == "mini-lookup":
            return {}
        if action == "mini-admin-session":
            return self.sessions.get(body["proof"], {})
        if action.endswith("start"):
            self.scans[body["id"]] = "waiting"
            self.scene = body["id"]
            return {"expiresAt": datetime.fromtimestamp(time.time() + 300, timezone.utc).isoformat()}
        if action.endswith(("identify", "confirm")):
            self.scans[body["id"]] = "scanned" if action.endswith("identify") else "confirmed"
            return {"state": "known" if action.endswith("identify") else "confirmed"}
        state = self.scans[body["id"]]
        if action == "mini-admin-poll" and state == "confirmed":
            self.sessions[body["tokenHash"]] = {
                "userId": "531a9ebc-c42f-4503-920e-f0c5e3604d4a", "displayName": "管理员", "wechatAppId": MINI_APP,
                "wechatOpenId": OPERATOR, "expiresAt": "2099-01-01T00:00:00+00:00"}
        return {"state": state}

    def phone(self, action):
        return self.web.post(LOGIN + "/mini/authorize", json={"scene": self.scene, "code": "c", "action": action})


def test_codes_open_the_trial_version_until_the_mini_program_is_released(tmp_path, monkeypatch):
    monkeypatch.setenv("YHCPOWER_MINI_TRIAL_CODES", "1")
    monkeypatch.setattr(Site, "version", "trial")
    assert Site(tmp_path, monkeypatch).web.post(LOGIN + "/start").status_code == 200


def test_web_and_admin_scans_both_open_the_released_mini_program(tmp_path, monkeypatch):
    site = Site(tmp_path, monkeypatch)
    reply = site.web.post(LOGIN + "/start").json()
    assert reply["mode"] == "mini-program" and reply["qrImage"] == QR
    assert site.phone("identify").json() == {"state": "known"}

    reply = site.admin.post(ACCESS + "/start").json()
    assert reply["mode"] == "mini-program" and reply["qrImage"] == QR
    assert site.scene.startswith(ADMIN_CHALLENGE_PREFIX)
    site.who = WechatIdentity(MINI_APP, "someone-else", "union")
    assert site.phone("identify").status_code == 403
    assert site.admin.post(ACCESS + "/poll").json() == {"state": "waiting"}
    site.who = WechatIdentity(MINI_APP, OPERATOR, None)
    assert site.phone("register").status_code == 403
    assert site.phone("identify").json() == {"state": "known", "target": "admin"}
    assert site.admin.post(ACCESS + "/poll").json() == {"state": "scanned"}
    assert site.phone("confirm").json() == {"state": "confirmed", "target": "admin"}
    done = site.admin.post(ACCESS + "/poll").json()
    assert done["state"] == "confirmed" and done["session"]["displayName"] == "管理员"
    assert site.admin.get("/api/v2/admin-access/session").status_code == 200
    # Losing the configured identity ends access at once, for someone who is not on the staff list either.
    async def nobody(self, user_id):
        return None
    monkeypatch.setattr("yhcpower_platform.admin_staff.repository.PostgresStaffRepository.person", nobody)
    next(iter(site.sessions.values()))["wechatOpenId"] = "someone-else"
    assert site.admin.get("/api/v2/admin-access/session").status_code == 401


def test_admin_can_stay_on_the_official_account_until_the_file_changes(tmp_path, monkeypatch):
    site = Site(tmp_path, monkeypatch, admin_app="wx0000000000000002")
    reply = site.admin.post(ACCESS + "/start").json()
    assert reply["qrImage"].startswith("data:image/svg+xml") and "mode" not in reply
    assert site.calls == ["start"]


def test_production_mini_program_serves_the_account_and_messages_only(tmp_path, monkeypatch):
    site = Site(tmp_path, monkeypatch)
    choice = lambda **body: site.web.post(LOGIN + "/mini/choice", json={"code": "c", **body})
    assert choice(action="lookup").json() == {"state": "register", "nickname": ""}
    assert choice(action="energy").status_code == choice(action="projects").status_code == 404
    assert choice(action="channel").status_code == choice(action="consent").status_code == 422
    assert "未完成" in site.web.get(LOGIN + "/mini/notice-callback").text


def test_code_names_the_version_and_admin_needs_mini_sign_in(monkeypatch):
    sent = []

    class Opener:
        def open(self, request, timeout):
            sent.append(json.loads(request.data)["env_version"])
            raise OSError

    monkeypatch.setattr(wx, "build_opener", lambda *_: Opener())
    monkeypatch.setattr(wx, "_request", lambda *_, **__: {"access_token": "test"})
    for options in ({}, {"mini_version": "release"}):
        with pytest.raises(wx.WechatIdentityError):
            WechatIdentityClient(lambda _: (MINI_APP, "fixture"), **options).mini_login_qr("a" * 32)
    assert sent == ["trial", "release"]
    with pytest.raises(ValueError, match="administrator"):
        StagingWechatLogin(object(), object(), object(), admin_identity=WechatIdentity(MINI_APP, OPERATOR, None))


def test_promotion_link_registers_through_the_mini_program(tmp_path, monkeypatch):
    code, scenes, bodies = UUID("1f0c3a52-7a44-4e0b-9d55-0f3b8f6f2ad1"), [], []
    site = Site(tmp_path, monkeypatch)

    async def valid(_, value):
        return value == code

    async def call(_, action, body):
        bodies.append((action, body))
        return {"state": "registered"}

    monkeypatch.setattr(StagingWechatLoginRepository, "invite_valid", valid)
    monkeypatch.setattr(StagingWechatLoginRepository, "call", call)
    monkeypatch.setattr(WechatIdentityClient, "_mini_qr", lambda _, scene: scenes.append(scene) or QR)
    # The same address works in any browser; no official-account sign-in starts.
    page = site.web.get(f"/auth/wechat/invite/{code}", follow_redirects=False)
    assert page.status_code == 200 and QR in page.text and "公众号" not in page.text
    assert "img-src 'self' data:" in page.headers["content-security-policy"] and "set-cookie" not in page.headers
    gone = site.web.get(f"/auth/wechat/invite/{UUID(int=1)}")
    assert gone.status_code == 404 and "推广链接已失效" in gone.text
    assert len(scenes) == 1 and len(scenes[0]) == 24 and invite_code(scenes[0]) == code and bodies == []

    choice = lambda **body: site.web.post(LOGIN + "/mini/choice", json={"code": "c", **body})
    assert choice(action="register", nickname="新用户", invite=scenes[0]).json() == {"state": "registered"}
    assert choice(action="register", nickname="新用户").json() == {"state": "registered"}
    assert [action for action, _ in bodies] == ["mini-invite-register", "mini-register-self"]
    assert bodies[0][1]["invite"] == str(code) and "invite" not in bodies[1][1]
    assert choice(action="lookup", invite=scenes[0]).status_code == 422
    assert choice(action="register", nickname="新用户", invite="a" * 32).status_code == 422
    with pytest.raises(wx.WechatIdentityError):
        WechatIdentityClient(lambda _: (MINI_APP, "fixture")).mini_invite_qr("a" * 32)


def test_the_platform_draws_a_link_that_leads_to_the_mini_program(tmp_path, monkeypatch):
    import base64
    import io
    from PIL import Image
    monkeypatch.setenv("YHCPOWER_LOGIN_LINK", "1")
    monkeypatch.setenv("YHCPOWER_VERIFICATION_DIR", str(tmp_path))
    (tmp_path / "AbCd1234.txt").write_text("proof", encoding="utf-8")
    drawn = []
    monkeypatch.setattr("yhcpower_platform.identity_oem.staging_wechat_login.link_qr", lambda link: drawn.append(link) or link_qr(link))
    from yhcpower_platform.identity_oem.login_link import link_qr
    site = Site(tmp_path, monkeypatch)
    asked = []
    monkeypatch.setattr(site, "qr", lambda client, scene: asked.append(scene) or QR)
    started = site.web.post(LOGIN + "/start", json={}).json()
    link = "https://auth.example.test/auth/wechat/go/main/" + site.scene
    assert drawn == [link] and asked == []
    kind, data = started["qrImage"].split(",")
    image = Image.open(io.BytesIO(base64.b64decode(data)))
    assert kind == "data:image/png;base64" and image.format == "PNG" and 280 <= image.width <= 1280
    # The page behind the link shows the mini program code of the same sign-in, only inside WeChat.
    path, phone = "/auth/wechat/go/main/", {"User-Agent": "MicroMessenger"}
    assert site.web.get(path + site.scene).status_code == 400 and asked == []
    page = site.web.get(path + site.scene, headers=phone)
    assert page.status_code == 200 and QR in page.text and asked == [site.scene]
    # A customer's own mini program gets links of its own; WeChat checks each with a file beside them.
    for owner in ("main", "customer-1"):
        assert site.web.get(f"/auth/wechat/go/{owner}/AbCd1234.txt").text == "proof"
    assert site.web.get("/auth/wechat/go/customer-1/" + "b" * 32, headers=phone).status_code == 404
    assert site.web.get(path + ADMIN_CHALLENGE_PREFIX + "b" * 24, headers=phone).status_code == 404
    assert site.web.get(path + "nonsense", headers=phone).status_code in (404, 422)
    # The admin keeps mini program codes.
    assert site.admin.post(ACCESS + "/start", json={}).json()["qrImage"] == QR and len(drawn) == 1
