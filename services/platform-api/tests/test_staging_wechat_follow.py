import asyncio

import pytest

from yhcpower_platform.identity_oem.staging_wechat_login import StagingWechatLogin
from yhcpower_platform.identity_oem.wechat_demo import DemoError
from yhcpower_platform.identity_oem.wechat_identity import WechatIdentity, WechatIdentityError


class Identity:
    def __init__(self):
        self.status = False
        self.lookups = []

    def official_account_identity(self, code):
        if code == "invalid":
            raise WechatIdentityError("invalid")
        return WechatIdentity("official", "verified-openid", None)

    def official_account_follow(self, identity):
        self.lookups.append(identity.open_id)
        if self.status is None:
            raise WechatIdentityError("unavailable")
        return self.status, None

    def official_account_follow_qr_url(self):
        return "http://weixin.qq.com/q/official-follow"


class Repository:
    def __init__(self):
        self.actions = []

    async def call(self, action, body):
        self.actions.append((action, body))
        if action == "follow-status":
            return {"appId": "official", "openId": "verified-openid", "unionId": None}
        return {"state": "confirmed"}


def test_each_scan_and_remembered_dialog_checks_live_follow_status(monkeypatch):
    provider, repo = Identity(), Repository()
    login = StagingWechatLogin(repo, provider)
    rendered_urls = []

    def render_qr(url):
        rendered_urls.append(url)
        return "data:image/svg+xml;base64,AA=="

    monkeypatch.setattr("yhcpower_platform.identity_oem.staging_wechat_login.qr", render_qr)
    for scan, expected in (("a", "unfollowed"), ("b", "unfollowed"), ("c", "followed")):
        provider.status = scan == "c"
        assert asyncio.run(login.exchange("code", scan * 64, "X" * 43)) == (scan * 32, expected)
    user = {"wechatAppId": "official", "wechatOpenId": "verified-openid"}
    provider.status = False
    for _ in range(2):
        view = asyncio.run(login.remembered_follow(user))
        assert view["followStatus"] == "unfollowed"
        assert view["followQrImage"].startswith("data:image/svg+xml;base64,")
    provider.status = True
    assert asyncio.run(login.remembered_follow(user)) == {"followStatus": "followed", "followQrImage": None}
    assert provider.lookups == ["verified-openid"] * 6
    assert rendered_urls == ["http://weixin.qq.com/q/official-follow"] * 2


def test_follow_remains_optional_and_cannot_replace_oauth():
    provider, repo = Identity(), Repository()
    login = StagingWechatLogin(repo, provider)
    browser, challenge = "X" * 43, "a" * 32
    with pytest.raises(DemoError):
        asyncio.run(login.exchange("invalid", challenge * 2, browser))
    assert [action for action, _ in repo.actions] == ["exchange"]
    provider.status = None
    assert asyncio.run(login.exchange("code", challenge * 2, browser))[1] == "unknown"
    assert asyncio.run(login.mobile(challenge, browser, {"action": "confirm-followed", "challengeId": challenge})) == {"state": "unknown"}
    assert asyncio.run(login.mobile(challenge, browser, {"action": "confirm", "challengeId": challenge})) == {"state": "unknown"}
    provider.status = True
    assert asyncio.run(login.mobile(challenge, browser, {"action": "confirm", "challengeId": challenge})) == {"state": "confirmed"}
    assert repo.actions[-1][0] == "confirm-followed"
    assert "phone" not in repo.actions[-1][1]
