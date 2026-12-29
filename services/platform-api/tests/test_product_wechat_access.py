from datetime import datetime, timezone
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from yhcpower_platform.catalog_access import CatalogAccessGate
from yhcpower_platform.identity_oem.product_wechat_access import ProductWechatAccess
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings


USER_ID = "531a9ebc-c42f-4503-920e-f0c5e3604d4a"
TOKEN = "a" * 43
ORIGIN = "https://product.example.test"
HEADERS = {"Authorization": f"Bearer {TOKEN}", "X-YHCPower-Client-Id": "desktop-product"}
CATALOG = "/api/v2/account/catalog"


class Official:
    async def start(self, *, organization=None):
        return {"mode": "official-account"}

    async def desktop(self, action, body):
        return {"state": action}

    async def remembered_follow(self, user):
        return {"followStatus": "followed"}

    async def desktop_session(self, token, replacement):
        if token != TOKEN:
            return None
        return {
            "userId": USER_ID, "displayName": "微信用户", "loginName": "wechat-user",
            "wechatOpenId": "private-openid", "wechatAppId": "private-app",
            "issuedAtEpochSeconds": 1800000000, "expiresAtEpochSeconds": 1800604800,
            "expiresAt": "2027-01-22T08:00:00Z",
        }


@pytest.fixture
def client():
    access = ProductWechatAccess(Official(), "production", ORIGIN)
    app = FastAPI()
    app.include_router(access.router())
    gate = CatalogAccessGate(access)

    from fastapi import Request

    @app.get("/maintain")
    async def maintain(request: Request):
        return await gate.require(request, "PRODUCT_CATALOG", "MAINTAIN", "CN")

    return TestClient(app)


def test_product_mode_requires_environment_specific_origin_database_and_credentials(tmp_path):
    settings = dict(environment="production", version_manifest_path=Path("manifest.json"),
                    product_wechat_official=True, database_url="postgresql://db/product",
                    wechat_login_origin=ORIGIN, wechat_login_credentials_dir=tmp_path)
    assert Settings(**settings).product_wechat_official
    for field, value in (("environment", "dev"), ("database_url", None),
                         ("wechat_login_origin", "http://127.0.0.1:18205"),
                         ("wechat_login_credentials_dir", None), ("staging_wechat_simulator", True)):
        with pytest.raises(ValidationError):
            Settings(**{**settings, field: value})


@pytest.mark.parametrize(("environment", "title"), [
    ("production", "登录源和储"),
    ("staging", "登录源和储测试服"),
])
def test_wechat_mobile_login_title_matches_deployment(tmp_path, environment, title):
    settings = Settings(environment=environment, version_manifest_path=tmp_path / "manifest.json",
                        product_wechat_official=True, database_url="postgresql://db/product",
                        wechat_login_origin=ORIGIN, wechat_login_credentials_dir=tmp_path)
    client = TestClient(create_app(settings=settings), base_url=ORIGIN)
    response = client.get("/auth/wechat/callback")
    assert response.status_code == 422
    assert f"<title>{title}</title>" in response.text
    assert f"<h1>{title}</h1>" in response.text
    assert response.text.count(">确认登录源和储</button>") == 2
    assert "登录桌面端" not in response.text
    assert "确认平台管理员登录" in response.text


def test_official_session_issues_read_receipts_only(client):
    response = client.get(CATALOG + "/read-context", params={"countryCode": "CN"}, headers=HEADERS)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    data = response.json()
    assert data["subjectDisplayName"] == "微信用户"
    for receipt in data["receipts"]:
        assert (receipt["subjectId"], receipt["environment"], receipt["origin"], receipt["operation"]) == (
            USER_ID, "production", ORIGIN, "READ")
    assert client.get("/maintain", headers=HEADERS).status_code == 403
    assert client.get(CATALOG + "/read-context?countryCode=US", headers=HEADERS).status_code == 403
    assert client.get(CATALOG + "/read-context?countryCode=CN&scopeType=OEM", headers=HEADERS).status_code == 403


def test_acceptance_and_cross_actor_credentials_cannot_issue_receipts(client):
    url = CATALOG + "/read-context?countryCode=CN"
    for headers in ({}, {**HEADERS, "Origin": "https://another.example.test"},
                    {**HEADERS, "Cookie": "__Host-yhcpower-session=acceptance"},
                    {**HEADERS, "X-YHCPower-Actor-Id": "other"},
                    {**HEADERS, "Authorization": "Bearer " + "b" * 43}):
        assert client.get(url, headers=headers).status_code in (401, 403)
    assert client.get(url, headers=[*HEADERS.items(), ("Authorization", f"Bearer {TOKEN}")]).status_code == 401


def test_official_only_login_and_renewal(client):
    login = "/api/v2/account/wechat"
    assert client.post(login + "/start", json={}).json() == {"mode": "official-account"}
    assert client.post(login + "/poll", json={}).json() == {"state": "poll"}
    assert client.post(login + "/start", json={"oversized": "a" * 2048}).status_code == 413
    reply = client.post(login + "/resume", headers=HEADERS).json()
    assert reply["user"]["userId"] == USER_ID
    assert "wechatOpenId" not in reply["user"]
    assert len(reply["token"]) == 43
    assert client.post("/api/v2/account/wechat-demo/start", json={}).status_code == 404
