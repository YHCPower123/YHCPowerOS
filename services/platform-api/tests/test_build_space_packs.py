"""More room for the files of 工程记录 goes through the same orders as more cloud projects. What the room does: test_build_records.py."""
import asyncio
from datetime import datetime, timezone
import os
from uuid import uuid4

from fastapi import HTTPException
import pytest

from account_access_fixture import add_account_access
from test_product_commerce import MIGRATIONS, Provider, configure, fixture_admin, owned_database, repositories, seed_account
from yhcpower_platform.build_records import storage
from yhcpower_platform.identity_oem.product_commerce import BalanceQuote, ProductCommerce, space_pack_offers
from yhcpower_platform.identity_oem.wechat_native_pay import WechatPayment


def test_a_renewal_is_offered_only_for_a_pack_that_is_not_renewed_yet():
    offer, quote = {"gb": 3, "yearlyPriceFen": 700}, ("SPACE_PACK", 700, 0)
    assert space_pack_offers(None) == {} == space_pack_offers({"offer": None, "packs": [{"renewed": False}]})
    assert space_pack_offers({"offer": offer, "packs": [{"renewed": True}]}) == {"SPACE-3": quote}
    assert space_pack_offers({"offer": offer, "packs": [{"renewed": False}]}) == {"SPACE-3": quote, "SPACE-3-RENEW": quote}


@pytest.mark.skipif(os.getenv("YHC_PRODUCT_COMMERCE_PG") != "1", reason="owned disposable database opt-in")
def test_room_is_bought_like_more_projects(owned_database, monkeypatch):
    async def run():
        async with fixture_admin(owned_database) as db:
            await add_account_access(db)
            await db.execute("SET check_function_bodies=off")
            # The teams are there already, with a stand-in for the projects (team_tables.py).
            await db.execute("DROP TABLE public.platform_project")
            await db.execute((MIGRATIONS / "000182_power_ledger.up.sql").read_text(encoding="utf-8"))
            await db.execute("ALTER TABLE public.platform_project ADD COLUMN team_id uuid REFERENCES public.team(team_id) ON DELETE SET NULL")
            for name in ("000191_project_stages", "000192_build_records"):
                await db.execute((MIGRATIONS / f"{name}.up.sql").read_text(encoding="utf-8"))
            await db.execute("UPDATE public.calculation_rule_release SET content=content||'{\"buildFiles\":{\"fileMb\":1,\"spaceMb\":{\"REGISTERED\":1,\"OEM\":2,\"TEAM_OEM\":3},"
                             "\"addOn\":{\"gb\":3,\"yearlyPriceFen\":700}}}' WHERE rule_key='ACCOUNT_ACCESS'")
            user = await seed_account(db)
        billing, settings = repositories(owned_database)
        await configure(settings, user)
        commerce = ProductCommerce(billing, settings, Provider(), space_packs=True, funds_enabled=True)

        async def room():
            view = await commerce.overview(user)
            return view["buildSpace"], {row["sku"]: row["amountFen"] for row in view["offers"] if row["kind"] == "SPACE_PACK"}

        # The small disk of a server is not sold.
        monkeypatch.setattr(storage, "place_now", lambda: storage.DISK)
        assert (await room())[1] == {}
        with pytest.raises(HTTPException) as refused:
            await commerce.create(user, "SPACE-3", channel="WECHAT")
        assert refused.value.detail == "PAYMENT_OFFER_UNAVAILABLE"
        monkeypatch.setattr(storage, "place_now", lambda: "ap-test/room-1")
        space, sold = await room()
        assert (space["mostBytes"], space["usedBytes"], space["keepDays"], space["packs"], sold) == (1 << 20, 0, 15, [], {"SPACE-3": 700})

        # Paid through WeChat, told twice; then renewed from the account's own money.
        order = await commerce.create(user, "SPACE-3", channel="WECHAT")
        payment = WechatPayment(order["order_id"].hex, "SUCCESS", 700, "20001", datetime.now(timezone.utc))
        await commerce.settle(payment)
        await commerce.settle(payment)
        space, sold = await room()
        assert (space["addedBytes"], space["keepDays"], len(space["packs"]), set(sold)) == (3 << 30, None, 1, {"SPACE-3", "SPACE-3-RENEW"})
        async with fixture_admin(owned_database) as db:
            await db.execute("INSERT INTO public.product_payment_order(order_id,user_id,sku,kind,amount_fen,points,state,transaction_id,paid_at,expires_at,channel) "
                             "VALUES($1,$2,'CASH-1000','CASH_TOPUP',1000,0,'FULFILLED','cash-space',now(),now(),'WECHAT')", cash := uuid4(), user)
            await db.execute("INSERT INTO public.product_prepaid_credit(order_id,user_id,amount_fen) VALUES($1,$2,1000)", cash, user)
        await commerce.purchase_balance(user, "SPACE-3-RENEW", BalanceQuote(requestId=uuid4(), amountFen=700, points=0))
        space, _ = await room()
        assert space["addedBytes"] == 3 << 30 and [pack["renewed"] for pack in space["packs"]] == [True, False]
        assert {"id": "SPACE-3", "name": "工程记录空间 3 GB", "amountFen": 700} in await commerce.mini_goods()

        # What was paid for blocks going back.
        with pytest.raises(Exception, match="paid for"):
            async with fixture_admin(owned_database) as db:
                await db.execute((MIGRATIONS / "000192_build_records.down.sql").read_text(encoding="utf-8"))
    asyncio.run(run())
