"""Payment inside the mini program, against a stand-in for WeChat and an owned PostgreSQL."""

import asyncio
import hashlib
import hmac
import json
import os
from types import SimpleNamespace
from uuid import UUID

from fastapi import FastAPI, HTTPException
import httpx
import pytest

from test_product_commerce import Provider, configure, fixture_admin, owned_database, repositories, seed_account
from yhcpower_platform.identity_oem.account_service import AccountError
from yhcpower_platform.identity_oem.product_commerce import MINI_PAYMENT, BalanceQuote, ProductCommerce, create_commerce_router
from yhcpower_platform.identity_oem.product_web_login import WebLogin
from yhcpower_platform.identity_oem.staging_wechat_login import MINI_APP
from yhcpower_platform.identity_oem.wechat_demo import DemoError
from yhcpower_platform.identity_oem.wechat_identity import WechatIdentity, WechatIdentityError
from yhcpower_platform.identity_oem.wechat_native_pay import WechatPayError
from yhcpower_platform.identity_oem.wechat_virtual_pay import WechatVirtualPay, goods

APP_KEY, SITE = "synthetic-app-key-0001", "https://site.example.test"
CONFIG = {"offerId": "1450000001", "appKey": APP_KEY, "environment": "sandbox"}
database = pytest.mark.skipif(os.environ.get("YHC_PRODUCT_COMMERCE_PG") != "1", reason="disposable PostgreSQL opt-in")


def signed(key, text):
    return hmac.new(key.encode(), text.encode(), hashlib.sha256).hexdigest()


class Wechat:
    """Keeps orders like WeChat: a trade number works once, and signatures cover the exact text."""

    def __init__(self):
        self.orders, self.reported, self.error = {}, [], None

    def mini_program_session(self, code):
        if code == "bad":
            raise WechatIdentityError("WECHAT_IDENTITY_API_40029")
        return WechatIdentity(MINI_APP, "open-" + code, None), "session-" + code

    def pay(self, payment, code, status=2):
        data = json.loads(payment["signData"])
        assert payment["mode"] == "short_series_goods"
        assert payment["paySig"] == signed(APP_KEY, "requestVirtualPayment&" + payment["signData"])
        assert payment["signature"] == signed("session-" + code, payment["signData"])
        assert data["env"] == 1 and data["offerId"] == CONFIG["offerId"]
        assert data["outTradeNo"] not in self.orders
        self.orders[data["outTradeNo"]] = {
            "openid": "open-" + code, "status": status, "order_fee": data["goodsPrice"] * data["buyQuantity"],
            "wx_order_id": "wx-" + data["outTradeNo"], "paid_time": 1_798_000_000}
        return data

    def mini_program_payment(self, path, body, signature):
        assert signature == signed(APP_KEY, path + "&" + body)
        if self.error:
            raise WechatIdentityError(self.error)
        asked = json.loads(body)
        order = self.orders.get(asked["order_id"])
        if path == "/xpay/notify_provide_goods":
            self.reported.append(asked["order_id"])
            order["status"] = 4
            return {"errcode": 0}
        assert path == "/xpay/query_order"
        if order is None or order["openid"] != asked["openid"]:
            raise WechatIdentityError("WECHAT_IDENTITY_API_268490002")
        return {"errcode": 0, "order": {"order_id": asked["order_id"], **order}}


def test_goods_match_what_is_set_up_in_wechat():
    assert goods("POINTS-SMALL", 990) == ("POINTS-SMALL", 1, 990)
    assert goods("PROJECTS-100-RENEW", 9900) == goods("PROJECTS-100", 9900) == ("PROJECTS-100", 1, 9900)
    assert goods("CASH-5000", 5000) == ("CASH", 50, 100)
    with pytest.raises(WechatPayError):
        goods("CASH-5050", 5050)


def test_configuration_is_private_and_complete(tmp_path):
    path = tmp_path / "virtual.json"
    path.write_text(json.dumps(CONFIG))
    path.chmod(0o640)
    assert WechatVirtualPay.from_file(path, None).sandbox
    path.chmod(0o644)
    with pytest.raises(WechatPayError):
        WechatVirtualPay.from_file(path, None)
    path.write_text(json.dumps({**CONFIG, "environment": "test"}))
    path.chmod(0o640)
    with pytest.raises(WechatPayError):
        WechatVirtualPay.from_file(path, None)


@database
def test_mini_program_orders_are_paid_checked_and_delivered_once(owned_database):
    async def run():
        billing, settings = repositories(owned_database)
        wechat, native = Wechat(), Provider()
        commerce = ProductCommerce(billing, settings, native, wechat_wallet_recharge_enabled=True,
                                   virtual=WechatVirtualPay(CONFIG, wechat))
        async with fixture_admin(owned_database) as admin:
            people = {"open-anna": await seed_account(admin), "open-ben": await seed_account(admin)}
            owner = people["open-anna"]
            await configure(settings, owner)

            async def mini_owner(who):
                if who.open_id not in people:
                    raise DemoError(403, "MINI_LOGIN_REQUIRED")
                return people[who.open_id]

            accounts = SimpleNamespace(throttle=lambda key: None)
            web = WebLogin(SimpleNamespace(mini_product=True, mini_owner=mini_owner), accounts, SITE)
            app = FastAPI()
            app.include_router(create_commerce_router(commerce, accounts, None, web_login=web))
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=SITE) as client:
                async def order(code, sku):
                    return await client.post(MINI_PAYMENT, json={"code": code, "sku": sku})

                assert (await order("bad", "POINTS-SMALL")).status_code == 401
                assert (await order("stranger", "POINTS-SMALL")).status_code == 403
                assert (await order("anna", "CASH-5050")).status_code == 502
                assert (await order("anna", "NOTHING")).status_code == 422

                # Leaving without paying and coming back makes a new order; the first stays unpaid.
                first = (await order("anna", "POINTS-SMALL")).json()
                assert (first["amountFen"], first["title"], first["state"], first["sandbox"]) == (200, "300 源力点", "WAITING", True)
                second = (await order("anna", "POINTS-SMALL")).json()
                assert second["id"] != first["id"]
                assert (await commerce.order(owner, UUID(first["id"])))["state"] == "CLOSED"

                # An attempt that can only continue in the mini program is not shown on the computer.
                assert [row["state"] for row in (await commerce.overview(owner))["orders"]] == ["CLOSED"]

                async def check(code, view):
                    return await client.post(MINI_PAYMENT + "/check", json={"code": code, "orderId": view["id"]})

                assert (await check("anna", second)).json()["state"] == "WAITING"
                assert (await check("ben", second)).status_code == 404
                wechat.pay(second["payment"], "anna")
                results = await asyncio.gather(*(check("anna", second) for _ in range(3)))
                assert {result.json()["state"] for result in results} == {"FULFILLED"}
                assert (await commerce.overview(owner))["balance"] == 300
                assert wechat.reported and set(wechat.reported) == {UUID(second["id"]).hex}

                # The abandoned payment sheet was still open and is paid after all.
                wechat.pay(first["payment"], "anna")
                await commerce.check_virtual_orders()
                view = await commerce.overview(owner, mini=True)
                assert view["balance"] == 600 and view["miniPayment"] is True
                assert {row["channel"] for row in view["orders"]} == {"WECHAT"}
                assert "miniPayment" not in await commerce.overview(owner)

                # A top-up is a number of one-yuan articles.
                cash = (await order("anna", "CASH-5000")).json()
                bought = wechat.pay(cash["payment"], "anna")
                assert (bought["productId"], bought["buyQuantity"], bought["goodsPrice"]) == ("CASH", 50, 100)
                # The member closed the mini program, and WeChat cannot be told at first.
                deliver = commerce.virtual.deliver

                async def unavailable(trade):
                    raise WechatPayError("WECHAT_PAY_UNAVAILABLE")
                commerce.virtual.deliver = unavailable
                await commerce.check_virtual_orders()
                funds = (await commerce.overview(owner, include_funds=True))["funds"]
                assert funds["prepaidFen"] == 5000 and UUID(cash["id"]).hex not in wechat.reported
                commerce.virtual.deliver = deliver
                await commerce.check_virtual_orders()
                assert wechat.reported[-1] == UUID(cash["id"]).hex
                assert (await commerce.overview(owner, include_funds=True))["funds"]["prepaidFen"] == 5000

                # A wrong amount is never delivered.
                wrong = (await order("ben", "POINTS-SMALL")).json()
                trade = wechat.pay(wrong["payment"], "ben")["outTradeNo"]
                wechat.orders[trade]["order_fee"] = 1
                assert (await check("ben", wrong)).status_code == 422
                await commerce.check_virtual_orders()  # Goes on, and only reports it.
                assert (await commerce.overview(people["open-ben"]))["balance"] == 0
                wechat.orders[trade]["order_fee"] = 200
                assert (await check("ben", wrong)).json()["state"] == "FULFILLED"

                # While WeChat is unreachable an unpaid attempt is not replaced.
                waiting = (await order("ben", "POINTS-SMALL")).json()
                wechat.error = "WECHAT_IDENTITY_UPSTREAM_FAILED"
                assert (await order("ben", "POINTS-SMALL")).status_code == 502
                assert (await commerce.order(people["open-ben"], UUID(waiting["id"])))["state"] == "WAITING"
                wechat.error = None

                # The computer: a QR code takes over, and the mini program takes over from a QR code.
                qr = await commerce.create(people["open-ben"], "POINTS-SMALL")
                assert qr["channel"] == "WECHAT" and qr["code_url"]
                again = (await order("ben", "POINTS-SMALL")).json()
                assert native.closed == [qr["order_id"].hex] and again["state"] == "WAITING"

                # Paying from the balance also replaces an attempt left in the mini program.
                paid = await commerce.purchase_balance(owner, "POINTS-SMALL", BalanceQuote(
                    requestId="10000000-0000-4000-8000-00000000abcd", amountFen=200, points=300))
                assert paid["channel"] == "BALANCE"

                # Owned editions are not sold twice.
                edition = (await order("ben", "PERSONAL")).json()
                assert edition["title"] == "源和储个人 OEM"
                wechat.pay(edition["payment"], "ben", status=4)
                assert (await check("ben", edition)).json()["state"] == "FULFILLED"
                assert (await order("ben", "PERSONAL")).json() == {"detail": "OEM_EDITION_ALREADY_OWNED"}

                def busy(key):
                    raise AccountError("ACCOUNT_LOGIN_THROTTLED", 429)
                accounts.throttle = busy
                assert (await order("anna", "POINTS-SMALL")).status_code == 429
            commerce.virtual = None
            with pytest.raises(HTTPException, match="PAYMENT_CHANNEL_UNAVAILABLE"):
                await commerce.virtual_checkout(owner, "POINTS-SMALL", "open-anna", "key")

    asyncio.run(run())
