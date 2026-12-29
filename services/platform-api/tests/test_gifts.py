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
    GIFTS, GiftContent, GiftRequest, ProductCommerce, RefundReconciliation, add_months, create_commerce_router, gift_quote, points_value,
    term_start,
)
from yhcpower_platform.commerce_wallet import LiveCommerceWallet
from yhcpower_platform.identity_oem.product_oem_brand import BrandSigner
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
    revoke = f"{GIFTS}/{uuid4()}/revoke"
    assert refusal(staff, "POST", revoke) == "ADMIN_OWNER_REQUIRED"
    assert change("POST", revoke)[:2] == ("用户账号", "撤回赠送")
    assert change("POST", revoke + "/preview") is None


def test_a_brand_lent_for_some_months_is_signed_as_installed_programs_accept_it():
    signer = object.__new__(BrandSigner)
    signer.environment, signer.sign = "staging", lambda fields, logo: fields
    issued = datetime.now(timezone.utc)
    brand = {"organization_id": uuid4(), "display_name": "Brand", "logo": b"", "edition": "TEAM", "monthly_expires_at": None}
    signed = signer.runtime_envelope(GIVER, brand, issued)
    assert (signed["edition"], signed["validUntil"]) == ("TEAM", None)
    signed = signer.runtime_envelope(GIVER, {**brand, "monthly_expires_at": issued + timedelta(hours=1)}, issued)
    assert (signed["edition"], signed["validUntil"]) == ("PERSONAL_MONTHLY", int((issued + timedelta(hours=1)).timestamp()))


async def add_account_names(db):
    # Only parts of the replaced functions have their tables in this small database.
    if await db.fetchval("SELECT to_regproc('public.product_account_names') IS NOT NULL"):
        return
    await db.execute("SET check_function_bodies=off")
    await db.execute((MIGRATIONS / "000165_account_directory.up.sql").read_text(encoding="utf-8"))


def test_team_months_are_valued_from_the_monthly_price():
    settings = SimpleNamespace(personalOemPriceFen=98_000, personalOemMonthlyPriceFen=990, personalOemMonthlyBonusPoints=1_000,
                               teamOemPriceFen=398_000, rechargeTiers=[])
    def quote(**content):
        return gift_quote(GiftContent(userId=GIVER, **content), settings)[1:]
    assert quote(kind="TEAM", months=2) == (8_041, 2_000)
    assert quote(kind="TEAM", months=36) == (144_742, 36_000)
    assert quote(kind="TEAM") == (398_000, 50_000)
    assert quote(kind="PERSONAL_MONTHLY", months=2) == (1_980, 2_000)
    settings.personalOemMonthlyPriceFen = 9_900
    assert quote(kind="TEAM", months=36)[0] == 398_000


def test_a_shortened_period_keeps_its_day_of_the_month():
    zone = timezone(timedelta(hours=8))
    start, end = datetime(2026, 1, 31, tzinfo=zone), datetime(2026, 2, 28, tzinfo=zone)
    assert term_start(start, end) == start
    assert term_start(start, datetime(2026, 2, 13, tzinfo=zone)).day == 13
    assert term_start(None, end) < end and add_months(start, 1) == end and add_months(start, 12).year == 2027


@pytest.mark.skipif(os.getenv("YHC_PRODUCT_COMMERCE_PG") != "1", reason="owned disposable database opt-in")
def test_gifts_open_the_rights_and_stay_apart_from_income(owned_database):
    async def run():
        async with fixture_admin(owned_database) as db:
            await add_account_access(db)
            await add_account_names(db)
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
        await refused(gift(user, "PERSONAL", 98_000, months=2), "GIFT_INVALID")
        await refused(gift(user, "PERSONAL_MONTHLY", 990), "GIFT_INVALID")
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


@pytest.mark.skipif(os.getenv("YHC_PRODUCT_COMMERCE_PG") != "1", reason="owned disposable database opt-in")
def test_gifts_end_and_can_be_taken_back_without_touching_what_was_paid(owned_database):
    async def run():
        async with fixture_admin(owned_database) as db:
            await add_account_access(db)
            await add_account_names(db)
            monthly, team, saver, promoter = [await seed_account(db) for _ in range(4)]
            await db.execute("INSERT INTO public.product_referral_invite(referrer_id) VALUES($1)", promoter)
            await db.execute("INSERT INTO public.staging_wechat_phone(user_id,phone) VALUES($1,'13800000001')", promoter)
            await db.execute("INSERT INTO public.product_referral_binding(referred_id,referrer_id) VALUES($1,$2)", team, promoter)
        billing, settings = repositories(owned_database)
        await configure(settings, monthly)
        commerce = ProductCommerce(billing, settings, Provider(), project_packs=True, funds_enabled=True)
        now = datetime.now(timezone.utc)
        prices = await settings.read()
        bonus = prices.personalOemMonthlyBonusPoints

        async def give(owner, kind, **extra):
            content = GiftContent(userId=owner, kind=kind, **extra)
            value = (await commerce.quote_gift(content))["amountFen"]
            wish = GiftRequest(**content.model_dump(), requestId=uuid4(), amountFen=value, note="试用")
            await commerce.give(wish, GIVER, "管理员")
            return wish.requestId, value

        async def revoke(identity):
            expected = await commerce.revoke_gift(identity)
            done = await commerce.revoke_gift(identity, GIVER, "管理员", " 送错了 ")
            assert {**done, "expiresAt": None} == {**expected, "expiresAt": None}
            return done

        async def refused(work, code):
            with pytest.raises(HTTPException) as error:
                await work
            assert error.value.detail == code

        async def held(owner, edition):
            return next(row for row in (await commerce.overview(owner))["grants"] if row["edition"] == edition)

        async def balance(owner):
            return (await commerce.overview(owner))["balance"]

        async def pay(owner, sku, amount):
            order = await commerce.create(owner, sku, channel="WECHAT")
            await commerce.settle(WechatPayment(order["order_id"].hex, "SUCCESS", amount, uuid4().hex, datetime.now(timezone.utc)))

        def near(at, months):
            return abs(at - add_months(now, months)) < timedelta(days=4)

        # Three and two given months, then a paid one: each gift goes with its own time and points only.
        first, value = await give(monthly, "PERSONAL_MONTHLY", months=3)
        second, _ = await give(monthly, "PERSONAL_MONTHLY", months=2)
        await pay(monthly, "PERSONAL_MONTHLY", 990)
        assert near((await held(monthly, "PERSONAL_MONTHLY"))["expiresAt"], 6)
        before = (await commerce.overview(monthly))["grants"], await balance(monthly)
        quote = await commerce.revoke_gift(first)
        assert ((await commerce.overview(monthly))["grants"], await balance(monthly)) == before
        assert (quote["points"], quote["returnedFen"], quote["edition"]) == (3 * bonus, value, "SHORTENED")
        await revoke(first)
        assert near((await held(monthly, "PERSONAL_MONTHLY"))["expiresAt"], 3) and await balance(monthly) == 3 * bonus
        await refused(commerce.revoke_gift(first), "GIFT_ALREADY_REVOKED")
        await revoke(second)
        assert near((await held(monthly, "PERSONAL_MONTHLY"))["expiresAt"], 1) and await balance(monthly) == bonus
        await refused(commerce.revoke_gift(uuid4()), "GIFT_NOT_FOUND")

        # The team edition for some months, then for good, and both taken back.
        months, _ = await give(team, "TEAM", months=2)
        assert near((await held(team, "TEAM"))["expiresAt"], 2) and await commerce.member_access_until(team)
        always, _ = await give(team, "TEAM")
        assert (await held(team, "TEAM"))["expiresAt"] is None
        back = await revoke(always)
        assert back["edition"] == "SHORTENED" and near(back["expiresAt"], 2) and back["returnedFen"] == prices.teamOemPriceFen
        assert (await revoke(months))["edition"] == "ENDED"
        assert not (await held(team, "TEAM"))["active"] and await commerce.member_access_until(team) is None
        assert await balance(team) == 0 and (await commerce.overview(team))["projects"]["limit"] == 10

        # Bought while it was only lent: the purchase stays when the gift goes, and only the purchase pays the promoter.
        months, _ = await give(team, "TEAM", months=1)
        async with fixture_admin(owned_database) as db:
            assert await db.fetchval("SELECT count(*) FROM public.product_promotion_credit WHERE referrer_id=$1", promoter) == 0
        await pay(team, "TEAM", prices.teamOemPriceFen)
        assert (await revoke(months))["edition"] == "KEPT"
        assert (await held(team, "TEAM"))["active"] and (await held(team, "TEAM"))["expiresAt"] is None
        async with fixture_admin(owned_database) as db:
            assert [tuple(row) for row in await db.fetch("SELECT basis_fen FROM public.product_promotion_credit WHERE referrer_id=$1", promoter)] == [
                (prices.teamOemPriceFen,)]

        # Points: what ends first is used first, the paid ones last, and only the unused part is taken back.
        long, _ = await give(saver, "POINTS", points=600)
        short, _ = await give(saver, "POINTS", points=300, months=1)

        async def use(points):
            async with billing.connect() as connection, connection.transaction():
                available = await LiveCommerceWallet.lock_balance(connection, saver)
                await connection.execute("UPDATE public.product_wallet SET available_points=$2 WHERE user_id=$1", saver, available - points)
                await connection.execute("INSERT INTO public.product_wallet_ledger(event_id,user_id,delta) VALUES($1,$2,$3)", uuid4(), saver, -points)

        async def left():
            rows = {row["id"]: row for row in (await commerce.list_gifts(0))["items"]}
            return rows[short]["pointsLeft"], rows[long]["pointsLeft"], rows[short]["state"], rows[long]["state"]

        await use(100)
        assert await left() == (200, 600, "ACTIVE", "ACTIVE")
        await use(300)
        assert await left() == (0, 500, "USED", "ACTIVE")
        await refused(commerce.revoke_gift(short), "GIFT_NOTHING_LEFT")

        # A running request holds the points for a moment.
        lent, _ = await give(saver, "POINTS", points=200, months=1)
        receipt = uuid4()
        async with billing.connect() as connection, connection.transaction():
            available = await LiveCommerceWallet.lock_balance(connection, saver)
            await LiveCommerceWallet.reserve(connection, saver, receipt, available, available)
        await refused(commerce.revoke_gift(long), "GIFT_POINTS_IN_USE")
        async with fixture_admin(owned_database) as db:
            await db.execute("UPDATE public.product_gift SET starts_at=now()-interval '31 days',ends_at=now()-interval '1 second' WHERE order_id=$1", lent)
        await commerce.expire_gifts()
        assert await balance(saver) == 0
        async with fixture_admin(owned_database) as db:
            await db.execute("UPDATE public.product_wallet_hold SET expires_at=now() WHERE receipt_id=$1", receipt)
        await asyncio.gather(commerce.expire_gifts(), commerce.expire_gifts())
        view = await commerce.overview(saver)
        assert view["balance"] == 500 and [(row["kind"], row["delta"]) for row in view["ledger"]][0] == ("GIFT_END", -200)
        await refused(commerce.revoke_gift(lent), "GIFT_NOTHING_LEFT")
        whole = next(row for row in (await commerce.list_gifts(0))["items"] if row["id"] == long)["amountFen"]
        back = await revoke(long)
        assert (back["points"], back["returnedFen"]) == (500, (whole * 1000 + 600) // 1200) and await balance(saver) == 0

        page = await commerce.list_gifts(0)
        assert page["totalFen"] == sum(row["amountFen"] - row["returnedFen"] for row in page["items"])
        row = next(row for row in page["items"] if row["id"] == long)
        assert (row["state"], row["revokedBy"], row["revokeNote"], row["pointsReturned"]) == ("REVOKED", "管理员", "送错了", 500)

        class Access:
            async def require_platform_administrator(self, request):
                if request.headers.get("x-owner") != "1":
                    raise HTTPException(403, "DENIED_OPERATION")
                return {"subject": {"user": {"userId": str(GIVER), "displayName": "管理员"}}}

        last, _ = await give(saver, "POINTS", points=600)
        app = FastAPI()
        app.include_router(create_commerce_router(commerce, None, Access()))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            address = f"{GIFTS}/{last}/revoke"
            assert [(await client.post(address + part, json={"note": "x"})).status_code for part in ("", "/preview")] == [403, 403]
            client.headers["x-owner"] = "1"
            assert (await client.post(address + "/preview")).json()["points"] == 600 and await balance(saver) == 600
            assert (await client.post(address, json={"note": "  "})).status_code == 422
            assert (await client.post(address, json={"note": "送错了"})).status_code == 200 and await balance(saver) == 0

    asyncio.run(run())
