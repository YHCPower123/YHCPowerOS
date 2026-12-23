import asyncio

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from yhcpower_platform.identity_oem.staging_wechat_login import ORIGIN, StagingWechatLogin
from yhcpower_platform.identity_oem.staging_wechat_routes import COOKIE, MESSAGE_COOKIE, create_staging_wechat_router
from yhcpower_platform.identity_oem.wechat_demo import DemoError
from yhcpower_platform.identity_oem.wechat_identity import WechatIdentity


CHALLENGE = "a" * 32
BROWSER = "B" * 43
MESSAGE = "c" * 32


class Repository:
    def __init__(self):
        self.actions = []

    async def call(self, action, body):
        self.actions.append((action, body))
        return {
            "follow-status": {"appId": "official", "openId": "openid", "unionId": None},
            "message-status": {"appId": "official", "openId": "openid"},
            "follow-message-begin": {"state": "following"},
            "follow-message-check": {"state": "checking", "appId": "official", "openId": "openid", "requestedAt": 100},
            "follow-message-claim": {"state": "claimed"},
            "phone-verify": {"state": "verifying", "smsId": "reference"},
        }.get(action, {"state": "confirmed"})


class Identity:
    followed = False
    subscribed_at = 101

    def official_account_follow(self, identity):
        return self.followed, "cross-app-id" if self.followed else None

    def official_account_authorization(self, callback, state):
        self.authorization = callback, state
        return "https://open.weixin.qq.com/connect/oauth2/authorize"

    def official_account_identity(self, code):
        assert code == "code"
        return WechatIdentity("official", "openid", "cross-app-id")

    def official_account_subscribed_at(self, identity):
        return self.subscribed_at if self.followed else None

    def official_account_send_login(self, identity, url):
        assert identity == WechatIdentity("official", "openid", None)
        self.message = url


class Sms:
    valid = False

    def verify(self, phone, sms_id, code):
        assert sms_id == "reference"
        return self.valid


def test_unfollowed_wechat_must_also_verify_phone():
    async def exercise():
        provider, repo, sms = Identity(), Repository(), Sms()
        login = StagingWechatLogin(repo, provider, sms)
        confirm = {"action": "confirm", "challengeId": CHALLENGE}
        assert await login.mobile(CHALLENGE, BROWSER, confirm) == {"state": "unfollowed"}
        assert [action for action, _ in repo.actions] == ["follow-status"]
        verify = {"action": "verify", "challengeId": CHALLENGE, "phone": "13900000000", "code": "123456"}
        with pytest.raises(DemoError) as exc:
            await login.mobile(CHALLENGE, BROWSER, verify)
        assert exc.value.code == "SMS_CODE_INVALID"
        assert repo.actions[-1][0] == "phone-verify"
        sms.valid = True
        assert await login.mobile(CHALLENGE, BROWSER, verify) == {"state": "confirmed"}
        assert repo.actions[-1][0] == "phone-bind"
        assert repo.actions[-1][1]["smsId"] == "reference"

    asyncio.run(exercise())


def test_message_oauth_has_its_own_cookie_and_rechecks_subscription():
    provider, repo = Identity(), Repository()
    app = FastAPI()
    app.include_router(create_staging_wechat_router(StagingWechatLogin(repo, provider)))
    with TestClient(app, base_url=ORIGIN, follow_redirects=False) as client:
        response = client.get(f"/auth/wechat/scan/{CHALLENGE}", headers={"user-agent": "MicroMessenger"})
        assert response.status_code == 302
        assert COOKIE in client.cookies
        response = client.get(f"/auth/wechat/scan/{MESSAGE}?source=message", headers={"user-agent": "MicroMessenger"})
        assert response.status_code == 302
        assert MESSAGE_COOKIE in client.cookies
        callback, state = provider.authorization
        assert callback == f"{ORIGIN}/auth/wechat/callback?source=message"
        response = client.get("/auth/wechat/callback", params={"source": "message", "state": state, "code": "code"})
        assert response.status_code == 200
        assert 'data-state="message-confirm"' in response.text
        assert repo.actions[-1][1]["unionId"] == "cross-app-id"
        body = {"action": "message-confirm", "challengeId": MESSAGE}
        assert client.post("/auth/wechat/mobile", json=body).status_code == 403
        assert client.post("/auth/wechat/mobile", json=body, headers={"origin": ORIGIN}).json() == {"state": "unfollowed"}
        provider.followed = True
        assert client.post("/auth/wechat/mobile", json=body, headers={"origin": ORIGIN}).json() == {"state": "confirmed"}
        assert repo.actions[-1][0] == "message-confirm"
        assert repo.actions[-1][1]["unionId"] == "cross-app-id"


def test_follow_message_is_claimed_only_for_a_new_follow_and_does_not_confirm_login():
    async def exercise():
        provider, repo = Identity(), Repository()
        login = StagingWechatLogin(repo, provider)
        started = await login.mobile(CHALLENGE, BROWSER, {"action": "follow", "challengeId": CHALLENGE})
        assert started["state"] == "following"
        assert started["url"].startswith("https://mp.weixin.qq.com/mp/profile_ext?")
        await login._check_follow_message(CHALLENGE, "hash")
        provider.followed = True
        provider.subscribed_at = 99
        await login._check_follow_message(CHALLENGE, "hash")
        assert not hasattr(provider, "message")
        provider.subscribed_at = 101
        await login._check_follow_message(CHALLENGE, "hash")
        assert provider.message.startswith("https://staging.example.com/auth/wechat/scan/")
        assert provider.message.endswith("?source=message")
        assert [action for action, _ in repo.actions] == [
            "follow-message-begin", "follow-message-check", "follow-message-check", "follow-message-check", "follow-message-claim",
        ]

    asyncio.run(exercise())


def test_configured_origin_controls_oauth_callback_and_mobile_requests():
    origin = "https://wechat-test.example.com"
    provider, repo = Identity(), Repository()
    login = StagingWechatLogin(repo, provider, origin=origin)
    app = FastAPI()
    app.include_router(create_staging_wechat_router(login))
    with TestClient(app, base_url=origin, follow_redirects=False) as client:
        assert client.get(f"/auth/wechat/scan/{CHALLENGE}",
                          headers={"user-agent": "MicroMessenger"}).status_code == 302
        assert provider.authorization[0] == origin + "/auth/wechat/callback"
        body = {"action": "confirm", "challengeId": CHALLENGE}
        assert client.post("/auth/wechat/mobile", json=body, headers={"origin": ORIGIN}).status_code == 403
        assert client.post("/auth/wechat/mobile", json=body, headers={"origin": origin}).json() == {"state": "unfollowed"}
