"""More cloud projects, bought for a year: who may buy, what it costs, when it ends, and how it is renewed."""
import asyncio
from datetime import datetime, timedelta, timezone
import json
import os
from uuid import uuid4

from fastapi import HTTPException
import pytest

from account_access_fixture import add_account_access
from test_product_commerce import MIGRATIONS, Provider, configure, fixture_admin, owned_database, repositories, seed_account
from yhcpower_platform.account_access.models import default_rule
from yhcpower_platform.identity_oem.product_commerce import BalanceQuote, ProductCommerce, project_pack_offers
from yhcpower_platform.identity_oem.wechat_native_pay import WechatPayment

SUCCESS = "SUCCESS"


def test_renewal_is_offered_only_for_a_pack_that_is_not_renewed_yet():
    offer = {"projects": 100, "yearlyPriceFen": 9900}
    assert project_pack_offers(None) == {} == project_pack_offers({"offer": None, "packs": [{"renewed": False}]})
    quote = ("PROJECT_PACK", 9900, 0)
    assert project_pack_offers({"offer": offer, "packs": [{"renewed": True}]}) == {"PROJECTS-100": quote}
    assert project_pack_offers({"offer": offer, "packs": [{"renewed": False}]}) == {"PROJECTS-100": quote, "PROJECTS-100-RENEW": quote}


@pytest.mark.skipif(os.getenv("YHC_PRODUCT_COMMERCE_PG") != "1", reason="owned disposable database opt-in")
def test_projects_are_bought_for_a_year_added_up_and_renewed(owned_database):
    async def run():
        async with fixture_admin(owned_database) as db:
            await add_account_access(db)
            row = await db.fetchrow("SELECT content,published_revision FROM public.calculation_rule_release r JOIN public.calculation_rule_state s "
                                    "USING(country_code,rule_key,published_revision) WHERE rule_key='ACCOUNT_ACCESS'")
            first, now = json.loads(row["content"]), default_rule()
            for key in ("energy-map", "project-hall"):   # Added by 000183 and 000186, which this small database does not have.
                first["modules"][key] = now["modules"][key]
            assert first | {"buildFiles": now["buildFiles"]} == now and row["published_revision"] == 3
            free, personal, team = [await seed_account(db) for _ in range(3)]
        billing, settings = repositories(owned_database)
        await configure(settings, free)
        commerce = ProductCommerce(billing, settings, Provider(), project_packs=True, funds_enabled=True)
        number = iter(range(10_000, 20_000))

        async def admin(query, *args):
            async with fixture_admin(owned_database) as db:
                return await db.fetchval(query, *args)

        async def buy(owner, sku, amount, at=None):
            order = await commerce.create(owner, sku, channel="WECHAT")
            assert order["amount_fen"] == amount
            payment = WechatPayment(order["order_id"].hex, SUCCESS, amount, str(next(number)), at or datetime.now(timezone.utc))
            await commerce.settle(payment)
            await commerce.settle(payment)  # WeChat may tell twice
            return order["order_id"]

        async def projects(owner):
            view = await commerce.overview(owner)
            return view["projects"], {row["sku"]: row["amountFen"] for row in view["offers"] if row["kind"] == "PROJECT_PACK"}

        # Free: the free number, and nothing to buy.
        state, sold = await projects(free)
        assert (state["limit"], state["keepDays"], sold) == (10, 15, {})
        with pytest.raises(HTTPException) as refused:
            await commerce.create(free, "PROJECTS-100", channel="WECHAT")
        assert refused.value.detail == "PAYMENT_OFFER_UNAVAILABLE"

        # Personal 100, team 300.
        await buy(personal, "PERSONAL", 98_000)
        await buy(team, "TEAM", 398_000)
        assert (await projects(personal))[0]["limit"] == 100
        state, sold = await projects(team)
        assert state["limit"] == 300 and sold == {"PROJECTS-100": 9900}

        # Two packs add up; each has its own year. No edition is opened by them.
        paid = datetime(2026, 12, 1, 9, tzinfo=timezone.utc)
        first = await buy(team, "PROJECTS-100", 9900, datetime.now(timezone.utc) - timedelta(days=300))
        await buy(team, "PROJECTS-100", 9900)
        state, sold = await projects(team)
        assert state["limit"] == 500 and state["added"] == 200 and set(sold) == {"PROJECTS-100", "PROJECTS-100-RENEW"}
        assert await admin("SELECT count(*) FROM public.product_oem_entitlement WHERE administrator_id=$1", team) == 1

        # Renewing continues the pack that ends first: more time, not more projects.
        renewal = await buy(team, "PROJECTS-100-RENEW", 9900)
        assert await admin("SELECT renews FROM public.cloud_project_pack WHERE order_id=$1", renewal) == first
        assert await admin("SELECT n.starts_at=p.expires_at FROM public.cloud_project_pack n JOIN public.cloud_project_pack p ON p.order_id=n.renews")
        state, _ = await projects(team)
        assert state["limit"] == 500 and [pack["renewed"] for pack in state["packs"]].count(True) == 1 and len(state["packs"]) == 3

        # A limit of one's own does not swallow what was paid for.
        await admin("SELECT public.cloud_project_set_limit($1,5)", team)
        assert (await projects(team))[0]["limit"] == 205
        await admin("SELECT public.cloud_project_set_limit($1,NULL)", team)

        # A year in Beijing time, also from the last day of February in a leap year.
        for start, end in ((paid, "2027-12-01 09:00:00+00"), (datetime(2028, 2, 29, 1, tzinfo=timezone.utc), "2029-02-28 01:00:00+00")):
            order = await buy(personal, "PROJECTS-100", 9900, start)
            assert await admin("SELECT expires_at=$2::text::timestamptz FROM public.cloud_project_pack WHERE order_id=$1", order, end)

        # After its end the saved projects stay and new ones are refused.
        await admin("DELETE FROM public.cloud_project_pack WHERE owner_user_id=$1", personal)
        await admin("UPDATE public.calculation_rule_release SET content=content||'{\"tiers\":{\"REGISTERED\":{\"projects\":1,\"keepDays\":15},\"OEM\":{\"projects\":1,\"keepDays\":null}},"
                    "\"addOn\":{\"projects\":1,\"yearlyPriceFen\":500}}' WHERE rule_key='ACCOUNT_ACCESS'")
        await buy(personal, "PROJECTS-1", 500)
        save = "SELECT public.cloud_project_save($1,$2,$3,10,'DESKTOP',NULL)"
        for sha in "ab":
            await admin(save, personal, uuid4(), sha * 64)
        await admin("UPDATE public.cloud_project_pack SET starts_at=starts_at-interval '2 years',expires_at=expires_at-interval '2 years' "
                    "WHERE owner_user_id=$1", personal)
        state, _ = await projects(personal)
        assert (state["used"], state["limit"], state["packs"]) == (2, 1, [])
        with pytest.raises(Exception, match="CLOUD_PROJECT_QUOTA_REACHED"):
            await admin(save, personal, uuid4(), "c" * 64)

        # From the account's own money as well.
        await admin("INSERT INTO public.product_payment_order(order_id,user_id,sku,kind,amount_fen,points,state,transaction_id,paid_at,expires_at,channel) "
                    "VALUES($1,$2,'CASH-1000','CASH_TOPUP',1000,0,'FULFILLED','cash',now(),now(),'WECHAT')", cash := uuid4(), personal)
        await admin("INSERT INTO public.product_prepaid_credit(order_id,user_id,amount_fen) VALUES($1,$2,1000)", cash, personal)
        await commerce.purchase_balance(personal, "PROJECTS-1", BalanceQuote(requestId=uuid4(), amountFen=500, points=0))
        assert (await projects(personal))[0]["limit"] == 2

        # Every OEM edition has the personal benefits, the team edition too.
        assert [await commerce.oem_member(owner) for owner in (free, personal, team)] == [False, True, True]
        assert await commerce.member_access_until(free) is None and await commerce.member_access_until(team) is not None

        # The admin account list names what was paid for, with the end of a monthly edition.
        async with fixture_admin(owned_database) as db:
            await db.execute((MIGRATIONS / "000164_account_paid_editions.up.sql").read_text(encoding="utf-8"))
            monthly, lapsed = await seed_account(db), await seed_account(db)
            await db.execute("INSERT INTO public.staging_wechat_phone(user_id,phone) VALUES($1,'13800001234')", monthly)
        for owner in (monthly, lapsed):
            await buy(owner, "PERSONAL_MONTHLY", 990)
        await admin("UPDATE public.product_oem_entitlement SET monthly_started_at=now()-interval '40 days',monthly_expires_at=now()-interval '1 day' "
                    "WHERE administrator_id=$1", lapsed)
        ids = [free, personal, team, monthly, lapsed]
        rows = {row["userId"]: row for row in json.loads(await admin("SELECT public.account_management_summaries($1::uuid[],false)", ids))}
        assert [rows[str(owner)]["entitlements"] for owner in ids] == [[], ["PERSONAL"], ["TEAM"], ["PERSONAL_MONTHLY"], []]
        assert [bool(rows[str(owner)]["entitlementExpiresAt"]) for owner in ids] == [False, False, False, True, False]
        assert (rows[str(monthly)]["phone"], rows[str(free)]["phone"]) == ("138****1234", None)
        assert rows[str(team)]["addedProjects"] == 200 and rows[str(free)]["addedProjects"] == 0
        # A monthly edition beside a lasting one has no end to show.
        await buy(monthly, "PERSONAL", 98_000)
        row, = json.loads(await admin("SELECT public.account_management_summaries($1::uuid[],false)", [monthly]))
        assert (row["entitlements"], row["entitlementExpiresAt"]) == (["PERSONAL", "PERSONAL_MONTHLY"], None)

        # Paid packs block going back.
        down = (MIGRATIONS / "000150_cloud_project_packs.down.sql").read_text(encoding="utf-8")
        with pytest.raises(Exception, match="paid for"):
            await admin_script(owned_database, down)
    asyncio.run(run())


async def admin_script(database, text):
    async with fixture_admin(database) as db:
        await db.execute(text)
