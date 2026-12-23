from uuid import UUID

from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient

from yhcpower_platform.identity_oem.payment_settings import PaymentSettings, create_payment_settings_router
from yhcpower_platform.identity_oem.product_commerce import offers


PATH = "/api/v2/admin/system/payment"
ADMIN = UUID("10000000-0000-4000-8000-000000000001")


class AdminAccess:
    async def require_platform_administrator(self, request: Request):
        if request.headers.get("X-Fixture-Role") != "admin":
            raise HTTPException(403, "DENIED_ROLE")
        return {"subject": {"user": {"userId": str(ADMIN)}}}


class Repository:
    settings = PaymentSettings(revision=1)

    async def read(self):
        return self.settings

    async def update(self, update, admin):
        assert admin == ADMIN
        if update.expectedRevision != self.settings.revision:
            return None
        self.settings = PaymentSettings(
            revision=self.settings.revision + 1, **update.model_dump(exclude={"expectedRevision"})
        )
        return self.settings


def test_admin_can_manage_revisioned_payment_settings():
    configured = False
    app = FastAPI()
    app.include_router(create_payment_settings_router(Repository(), AdminAccess(), lambda: configured))
    client = TestClient(app, headers={"X-Fixture-Role": "admin"})
    prices = {"personalOemPriceFen": 98_000, "teamOemPriceFen": 298_000}
    values = {"paymentEnabled": False, "aiDebitEnabled": False, "rechargeTiers": [], "maxAiPoints": None,
              "welcomeLoginPoints": 2000, **prices,
              "personalOemMonthlyPriceFen": 990, "personalOemMonthlyBonusPoints": 8_000}
    initial = client.get(PATH)
    assert initial.headers["cache-control"] == "no-store"
    assert initial.json() == {"revision": 1, "wechatConfigured": False, "alipayConfigured": False, **values}
    guest = {"X-Fixture-Role": "guest"}
    assert client.get(PATH, headers=guest).status_code == 403
    assert client.put(PATH, headers=guest, json={"expectedRevision": 1, **values}).status_code == 403

    tier = {"code": "TIER_1", "amountFen": 1234, "points": 100}
    change = {"expectedRevision": 1, **values, "paymentEnabled": True, "rechargeTiers": [tier]}
    assert client.put(PATH, json=change).json()["detail"] == "WECHAT_PAY_CREDENTIALS_NOT_CONFIGURED"
    ai_only = {"expectedRevision": 1, **values, "aiDebitEnabled": True, "maxAiPoints": 12}
    assert client.put(PATH, json=ai_only).json()["detail"] == "WECHAT_PAY_CREDENTIALS_NOT_CONFIGURED"
    assert client.put(PATH, json={"expectedRevision": 1}).status_code == 422
    configured = True
    assert client.put(PATH, json={**change, "rechargeTiers": []}).status_code == 422
    assert client.put(PATH, json={**change, "rechargeTiers": [tier, tier]}).status_code == 422
    assert client.put(PATH, json={**change, "rechargeTiers": [{**tier, "amountFen": 12.34}]}).status_code == 422
    assert client.put(PATH, json={**change, "welcomeLoginPoints": -1}).status_code == 422
    assert client.put(PATH, json={**change, "apiV3Key": "unaccepted-field"}).status_code == 422
    assert client.put(PATH, json={**change, "personalOemPriceFen": 0}).status_code == 422
    new_prices = {"personalOemPriceFen": 98_001, "teamOemPriceFen": 398_001}
    valid = client.put(PATH, json={**change, **new_prices, "aiDebitEnabled": True, "welcomeLoginPoints": 2300})
    assert valid.status_code == 200
    assert valid.json() == {
        "revision": 2, "wechatConfigured": True, "alipayConfigured": False, "paymentEnabled": True,
        "aiDebitEnabled": True, "rechargeTiers": [tier], "maxAiPoints": None, "welcomeLoginPoints": 2300, **new_prices,
        "personalOemMonthlyPriceFen": 990, "personalOemMonthlyBonusPoints": 8_000,
    }
    view = dict(valid.json())
    del view["wechatConfigured"]
    del view["alipayConfigured"]
    assert offers(PaymentSettings.model_validate(view))["PERSONAL"] == ("PERSONAL", 98_001, 50_000)
    assert offers(PaymentSettings.model_validate(view))["TEAM"] == ("TEAM", 398_001, 50_000)
    assert client.put(PATH, json=change).status_code == 409
    assert client.get(PATH).json() == valid.json()
    configured = False
    disabled = client.put(PATH, json={"expectedRevision": 2, **values})
    assert disabled.status_code == 200
    assert disabled.json() == {"revision": 3, "wechatConfigured": False, "alipayConfigured": False, **values}


def test_alipay_only_admin_payment_and_monthly_quote():
    app = FastAPI()
    app.include_router(create_payment_settings_router(Repository(), AdminAccess(), lambda: False, lambda: True))
    client = TestClient(app, headers={"X-Fixture-Role": "admin"})
    before = client.get(PATH).json()
    assert before["personalOemMonthlyPriceFen"] == 990
    assert before["personalOemMonthlyBonusPoints"] == 8000
    assert before["alipayConfigured"]
    updated = client.put(PATH, json={
        "expectedRevision": 1, "paymentEnabled": True, "aiDebitEnabled": True,
        "rechargeTiers": [{"code": "START", "amountFen": 990, "points": 10_000}],
        "personalOemPriceFen": 98_000, "teamOemPriceFen": 298_000,
        "personalOemMonthlyPriceFen": 1234, "personalOemMonthlyBonusPoints": 0,
    })
    assert updated.status_code == 200
    assert updated.json()["personalOemMonthlyPriceFen"] == 1234
    assert updated.json()["personalOemMonthlyBonusPoints"] == 0
