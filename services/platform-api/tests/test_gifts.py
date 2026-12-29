"""OEM editions and points given to a user by the platform: same rights as a purchase, never counted as income."""
import asyncio
from datetime import datetime, timedelta, timezone
import os
from types import SimpleNamespace
from uuid import uuid4

from fastapi import FastAPI, HTTPException
import httpx
import pytest

from account_access_fixture import add_account_access
from test_product_commerce import MIGRATIONS, Provider, configure, fixture_admin, owned_database, repositories, seed_account
from yhcpower_platform.admin_staff.policy import Person, change, refusal
from yhcpower_platform.identity_oem.product_commerce import (
    GIFTS, GiftRequest, ProductCommerce, RefundReconciliation, create_commerce_router, points_value,
)
from yhcpower_platform.identity_oem.wechat_native_pay import WechatPayment

GIVER = uuid4()


def test_points_are_valued_at_the_price_of_the_matching_recharge_tier():
    tiers = [SimpleNamespace(points=points, amountFen=amount) for points, amount in ((100_000, 8_000), (10_000, 1_000))]
    assert [points_value(points, tiers) for points in (10_000, 100_000, 20_000, 200_000, 5_000, 1)] == [1_000, 8_000, 2_000, 16_000, 500, 1]
    assert points_value(1_000, []) == 100


def test_only_the_owner_gives_and_the_log_names_it():
    staff = Person("1", "运营", roles=("OPERATIONS",))
    assert refusal(staff, "POST", GIFTS) == "ADMIN_OWNER_REQUIRED"
    assert refusal(staff, "GET", GIFTS) is None
    assert refusal(Person("2", "数据", roles=("DATA",)), "GET", GIFTS) == "ADMIN_ROLE_REQUIRED"
    assert change("POST", GIFTS)[:2] == ("用户账号", "赠送")
    assert change("POST", GIFTS + "/preview") is None


@pytest.mark.skipif(os.getenv("YHC_PRODUCT_COMMERCE_PG") != "1", reason="owned disposable database opt-in")
def test_gifts_open_the_rights_and_stay_apart_from_income(owned_database):
    async def run():
        async with fixture_admin(owned_database) as db:
            await add_account_access(db)
            # Only parts of the replaced functions have their tables in this small database.
            await db.execute("SET check_function_bodies=off")
            for name in ("000165_account_directory", "000178_product_gifts"):
                await db.execute((MIGRATIONS / f"{name}.up.sql").read_text(encoding="utf-8"))
            user, team, promoter, buyer = [await seed_account(db) for _ in range(4)]
            await db.execute("INSERT INTO public.product_referral_invite(referrer_id) VALUES($1)", promoter)
            await db.execute("INSERT INTO public.product_referral_binding(referred_id,referrer_id) VALUES($1,$2)", user, promoter)
            await db.execute("INSERT INTO public.staging_wechat_phone(user_id,phone) VALUES($1,'13800000000')", promoter)
        billing, settings = repositories(owned_database)
        await configure(settings, user)
        commerce = ProductCommerce(billing, settings, Provider(), project_packs=True, funds_enabled=True)
        month = (await settings.read()).personalOemMonthlyBonusPoints

        def gift(owner, kind, amount, **extra):
            return GiftRequest(requestId=uuid4(), userId=owner, kind=kind, amountFen=amount, note=" 老客户 ", **extra)

        async def give(value):
            return await commerce.give(value, GIVER, "管理员")

        async def refused(value, code):
            with pytest.raises(HTTPException) as error:
                await give(value)
            assert error.value.detail == code

        # Three months at once, sent twice: once. Then two more, added to the time that is left.
        three = gift(user, "PERSONAL_MONTHLY", 3 * 990, months=3)
        quote = await commerce.quote_gift(three)
        assert (quote["amountFen"], quote["points"]) == (2970, 3 * month)
        await asyncio.gather(give(three), give(three))
        view = await commerce.overview(user)
        assert view["balance"] == 3 * month and view["projects"]["limit"] == 100
        first_end = view["grants"][0]["expiresAt"]
        assert timedelta(days=88) < first_end - datetime.now(timezone.utc) < timedelta(days=93)
        assert abs(first_end - quote["expiresAt"]) < timedelta(minutes=1)
        await give(gift(user, "PERSONAL_MONTHLY", 2 * 990, months=2))
        assert (await commerce.overview(user))["grants"][0]["expiresAt"] - first_end > timedelta(days=57)
        await refused(three.model_copy(update={"userId": team}), "GIFT_CHANGED")

        # For good, with the points of the purchase; a second one, a changed price or an unknown user is refused.
        await refused(gift(team, "TEAM", 1), "GIFT_VALUE_CHANGED")
        await give(gift(team, "TEAM", 398_000))
        await refused(gift(team, "TEAM", 398_000), "OEM_EDITION_ALREADY_OWNED")
        await refused(gift(uuid4(), "TEAM", 398_000), "GIFT_USER_NOT_FOUND")
        await refused(gift(user, "POINTS", 200), "GIFT_INVALID")
        await refused(gift(user, "TEAM", 398_000, months=2), "GIFT_INVALID")
        state = await commerce.overview(team)
        assert state["balance"] == 50_000 and state["projects"]["limit"] == 300

        # Points only; the user reads a gift, not a payment, and the admin sees the value.
        await give(gift(team, "POINTS", 400, points=600))
        mine, theirs = await commerce.overview(team), await commerce.overview(team, include_gifts=True)
        assert mine["balance"] == 50_600 and mine["orders"] == []
        assert {row["kind"] for row in mine["ledger"]} == {"GIFT"}
        assert [(row["kind"], row["amountFen"], row["channel"]) for row in theirs["orders"]] == [("POINTS", 400, "GIFT"), ("TEAM", 398_000, "GIFT")]

        # An open payment for the same edition is finished first, so that it can still be delivered.
        waiting = await commerce.create(buyer, "PERSONAL", channel="WECHAT")
        await refused(gift(buyer, "PERSONAL", 98_000), "GIFT_PAYMENT_PENDING")
        await commerce.settle(WechatPayment(waiting["order_id"].hex, "SUCCESS", 98_000, "gift-1", datetime.now(timezone.utc)))

        with pytest.raises(HTTPException) as error:
            await commerce.reconcile_refund(RefundReconciliation(orderId=three.requestId, refundNumber="R1"), GIVER)
        assert error.value.detail == "PAYMENT_REFUND_ORDER_NOT_FOUND"
        async with fixture_admin(owned_database) as db:
            assert await db.fetchval("SELECT count(*) FROM public.product_promotion_credit WHERE referrer_id=$1", promoter) == 0
            assert await db.fetchval("SELECT bool_and(note='老客户' AND granted_by=$1 AND granted_by_name='管理员') FROM public.product_gift", GIVER)

        class Access:
            async def require_platform_administrator(self, request):
                if request.headers.get("x-owner") != "1":
                    raise HTTPException(403, "DENIED_OPERATION")
                return {"subject": {"user": {"userId": str(GIVER), "displayName": "管理员"}}}

        app = FastAPI()
        app.include_router(create_commerce_router(commerce, None, Access()))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            wish = {"userId": str(user), "kind": "POINTS", "points": 300}
            sent = {**wish, "requestId": str(uuid4()), "amountFen": 200, "note": "补偿"}
            assert [(await client.post(GIFTS + part, json=body)).status_code for part, body in (("", sent), ("/preview", wish))] == [403, 403]
            assert (await client.get(GIFTS)).status_code == 403
            client.headers["x-owner"] = "1"
            assert (await client.post(GIFTS + "/preview", json=wish)).json() == {"amountFen": 200, "points": 300, "expiresAt": None}
            assert (await client.post(GIFTS, json={**sent, "note": " "})).status_code == 422
            assert (await client.post(GIFTS, json=sent)).status_code == 200
            page = (await client.get(GIFTS)).json()
        value = 5 * 990 + 398_000 + 400 + 200
        assert (page["total"], page["totalFen"], page["monthFen"]) == (5, value, value)
        assert (page["items"][0]["note"], page["items"][0]["givenBy"], page["items"][0]["displayName"]) == ("补偿", "管理员", "Synthetic purchaser")
        assert page["items"][-1]["months"] == 3

    asyncio.run(run())
