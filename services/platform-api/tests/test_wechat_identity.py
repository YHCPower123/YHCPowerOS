from io import BytesIO
import json
import os
from urllib.error import URLError
from urllib.parse import parse_qs, urlsplit

import pytest

from yhcpower_platform.identity_oem import wechat_identity
from yhcpower_platform.identity_oem.wechat_identity import (
    WechatIdentity,
    WechatIdentityClient,
    WechatIdentityError,
)


@pytest.fixture
def wechat_message_bodies():
    return []


@pytest.fixture
def wechat(monkeypatch, wechat_message_bodies):
    replies = {}
    requests = []

    class Transport:
        def open(self, request, *, timeout):
            url = urlsplit(request.full_url)
            assert (url.scheme, url.netloc) == ("https", "api.weixin.qq.com")
            if url.path in ("/cgi-bin/stable_token", "/cgi-bin/qrcode/create", "/cgi-bin/message/custom/send"):
                assert request.get_method() == "POST"
                if url.path == "/cgi-bin/stable_token":
                    assert not url.query
                else:
                    assert parse_qs(url.query) == {"access_token": ["service-token"]}
                if url.path == "/cgi-bin/message/custom/send":
                    wechat_message_bodies.append(request.data)
                requests.append((url.path, json.loads(request.data)))
            else:
                assert request.get_method() == "GET"
                requests.append((url.path, parse_qs(url.query)))
            payload = replies[url.path]
            if isinstance(payload, Exception):
                raise payload
            return BytesIO(json.dumps(payload).encode())

    monkeypatch.setattr(wechat_identity, "build_opener", lambda *_: Transport())
    credentials = {'official-account': ('oa-app', 'oa-secret'), 'mini-program': ('mini-app', 'mini-secret')}
    return WechatIdentityClient(credentials.__getitem__), replies, requests


def test_official_account_login_message_sends_readable_utf8_on_the_wire(wechat, wechat_message_bodies):
    client, replies, _ = wechat
    replies["/cgi-bin/stable_token"] = {"access_token": "service-token"}
    replies["/cgi-bin/message/custom/send"] = {"errcode": 0}
    url = "https://staging.example.com/auth/wechat/scan/example?source=message"

    client.official_account_send_login(WechatIdentity("oa-app", "oa-open", None), url)

    [body] = wechat_message_bodies
    label = "点击确认登录源和储"
    notice = "请只确认由你本人发起的登录。"
    assert label.encode("utf-8") in body
    assert notice.encode("utf-8") in body
    assert json.loads(body) == {
        "touser": "oa-open",
        "msgtype": "text",
        "text": {"content": f'<a href="{url}">{label}</a>\n{notice}'},
    }


def test_apps_exchange_codes_separately_and_return_same_unionid(wechat):
    client, replies, requests = wechat
    replies["/sns/oauth2/access_token"] = {
        "openid": "oa-open", "unionid": "shared-union", "scope": "snsapi_userinfo",
        "access_token": "oa-token", "expires_in": 7200, "refresh_token": "oa-refresh",
    }
    replies["/sns/jscode2session"] = {
        "openid": "mini-open", "unionid": "shared-union", "session_key": "mini-session", "errcode": 0,
    }

    assert client.official_account_identity("oa-code") == WechatIdentity("oa-app", "oa-open", "shared-union")
    assert client.mini_program_identity("mini-code") == WechatIdentity("mini-app", "mini-open", "shared-union")
    assert requests == [
        ("/sns/oauth2/access_token", {
            "appid": ["oa-app"], "secret": ["oa-secret"], "code": ["oa-code"],
            "grant_type": ["authorization_code"],
        }),
        ("/sns/jscode2session", {
            "appid": ["mini-app"], "secret": ["mini-secret"], "js_code": ["mini-code"],
            "grant_type": ["authorization_code"],
        }),
    ]


@pytest.mark.parametrize("profile_openid", ["oa-open", "different-openid"])
def test_official_account_profile_must_belong_to_the_exchanged_openid(wechat, profile_openid):
    client, replies, requests = wechat
    replies["/sns/oauth2/access_token"] = {
        "openid": "oa-open", "scope": "snsapi_userinfo", "access_token": "oa-token",
        "expires_in": 7200, "refresh_token": "oa-refresh",
    }
    replies["/sns/userinfo"] = {
        "openid": profile_openid, "unionid": "shared-union", "nickname": "Fixture",
        "headimgurl": "", "privilege": [],
    }

    if profile_openid == "oa-open":
        assert client.official_account_identity("oa-code") == WechatIdentity("oa-app", "oa-open", "shared-union")
    else:
        with pytest.raises(WechatIdentityError, match="WECHAT_IDENTITY_RESPONSE_INVALID"):
            client.official_account_identity("oa-code")
    assert requests[-1] == ("/sns/userinfo", {
        "access_token": ["oa-token"], "openid": ["oa-open"], "lang": ["zh_CN"],
    })


def test_missing_unionid_is_not_replaced_with_openid(wechat):
    client, replies, _ = wechat
    replies["/sns/jscode2session"] = {"openid": "mini-open", "session_key": "mini-session"}
    assert client.mini_program_identity("mini-code") == WechatIdentity("mini-app", "mini-open", None)


def test_base_oauth_without_unionid_uses_the_official_account_openid(wechat):
    client, replies, requests = wechat
    replies["/sns/oauth2/access_token"] = {
        "openid": "oa-open", "scope": "snsapi_base", "access_token": "oa-token",
    }

    assert client.official_account_identity("oa-code") == WechatIdentity("oa-app", "oa-open", None)
    assert [path for path, _ in requests] == ["/sns/oauth2/access_token"]


@pytest.mark.parametrize("subscribed", [0, 1])
def test_official_account_follow_status_uses_verified_openid(wechat, subscribed):
    client, replies, requests = wechat
    replies["/cgi-bin/stable_token"] = {"access_token": "service-token", "expires_in": 7200}
    replies["/cgi-bin/user/info"] = {"openid": "oa-open", "subscribe": subscribed}
    assert client.official_account_follow(WechatIdentity("oa-app", "oa-open", None)) == (bool(subscribed), None)
    assert requests == [
        ("/cgi-bin/stable_token", {"appid": "oa-app", "secret": "oa-secret", "grant_type": "client_credential",
                                   "force_refresh": False}),
        ("/cgi-bin/user/info", {"access_token": ["service-token"], "openid": ["oa-open"], "lang": ["zh_CN"]}),
    ]


@pytest.mark.parametrize("profile", [
    {"openid": "different", "subscribe": 1, "unionid": "untrusted"},
    {"openid": "oa-open", "subscribe": 1, "unionid": "conflicting"},
    {"openid": "oa-open", "subscribe": 2},
])
def test_official_account_rejects_unreliable_follow_response(wechat, profile):
    client, replies, _ = wechat
    replies["/cgi-bin/stable_token"] = {"access_token": "service-token"}
    replies["/cgi-bin/user/info"] = profile
    with pytest.raises(WechatIdentityError, match="WECHAT_IDENTITY_RESPONSE_INVALID"):
        client.official_account_follow(WechatIdentity("oa-app", "oa-open", "oauth-union"))


def test_official_follow_qr_is_reused_and_independent_of_login(wechat):
    client, replies, requests = wechat
    replies["/cgi-bin/stable_token"] = {"access_token": "service-token"}
    url = "http://weixin.qq.com/q/official-follow-only"
    replies["/cgi-bin/qrcode/create"] = {"url": url, "expire_seconds": 86400}
    assert client.official_account_follow_qr_url() == url
    assert client.official_account_follow_qr_url() == url
    assert requests[-1] == ("/cgi-bin/qrcode/create", {
        "expire_seconds": 86400, "action_name": "QR_STR_SCENE",
        "action_info": {"scene": {"scene_str": "yhcpower-desktop-follow"}},
    })
    assert len(requests) == 2


@pytest.mark.parametrize("payload, reason", [
    ({"errcode": 40029, "errmsg": "private-code"}, "WECHAT_IDENTITY_API_40029"),
    (URLError("private-code"), "WECHAT_IDENTITY_UPSTREAM_FAILED"),
    ({"openid": "mini-open", "unionid": "shared-union"}, "WECHAT_IDENTITY_RESPONSE_INVALID"),
])
def test_failed_exchange_rejects_identity_and_does_not_disclose_provider_messages(wechat, payload, reason):
    client, replies, _ = wechat
    replies["/sns/jscode2session"] = payload
    with pytest.raises(WechatIdentityError) as error:
        client.mini_program_identity("private-code")
    assert str(error.value) == reason


def test_staging_reads_only_the_requested_secret_and_picks_up_rotation(tmp_path, wechat, monkeypatch):
    _, replies, requests = wechat
    if os.name == 'posix':
        monkeypatch.setattr(wechat_identity, '_STAGING_CREDENTIAL_OWNER', os.geteuid())
    replies['/sns/jscode2session'] = {'openid': 'mini-open', 'unionid': 'union', 'session_key': 'session'}
    client = WechatIdentityClient.from_staging_credentials(tmp_path)
    with pytest.raises(WechatIdentityError, match='WECHAT_OFFICIAL_ACCOUNT_NOT_CONFIGURED'):
        client.official_account_identity('oa-code')
    with pytest.raises(WechatIdentityError, match='WECHAT_MINI_PROGRAM_NOT_CONFIGURED'):
        client.mini_program_identity('mini-code')
    assert not requests

    def save(secret):
        pending = tmp_path / 'pending'
        pending.write_text(json.dumps({'appId': 'wx0000000000000001', 'appSecret': secret}), encoding='ascii')
        if os.name == 'posix':
            pending.chmod(0o640)
        pending.replace(tmp_path / 'mini-program.json')

    for secret in ('A' * 32, 'B' * 32):
        save(secret)
        assert client.mini_program_identity('mini-code').union_id == 'union'
        assert requests[-1][1]['secret'] == [secret]


def test_invalid_staging_secret_file_is_not_sent_upstream(tmp_path, wechat, monkeypatch):
    _, _, requests = wechat
    bad_file = tmp_path / 'official-account.json'
    bad_file.write_text(json.dumps({'appId': 'wx0000000000000001', 'appSecret': 'A' * 32}), encoding='ascii')
    if os.name == 'posix':
        bad_file.chmod(0o640)
        monkeypatch.setattr(wechat_identity, '_STAGING_CREDENTIAL_OWNER', os.geteuid())
    client = WechatIdentityClient.from_staging_credentials(tmp_path)
    with pytest.raises(WechatIdentityError, match='WECHAT_OFFICIAL_ACCOUNT_NOT_CONFIGURED'):
        client.official_account_identity('oa-code')
    assert not requests
