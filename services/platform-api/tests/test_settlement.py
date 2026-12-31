"""结算中心: the arithmetic, and both sides against a real database (opt-in)."""
import asyncio
from datetime import date, datetime, timedelta
import os
from uuid import uuid4

from fastapi import FastAPI
import httpx
import pytest

from yhcpower_platform.admin_staff.policy import Person, refusal
from yhcpower_platform.data_supply.issuer import code_digest, new_code
from yhcpower_platform.settlement import issuer, reporter
from yhcpower_platform.settlement.rules import BEIJING, bill, fee, month_of, next_month, ready_until, refund_fee, term_on


def test_fees_are_whole_fen_and_refunds_take_back_exactly_what_was_booked():
    assert [fee(9900, 500), fee(1000, 300), fee(50, 100), fee(49, 100), fee(1, 500)] == [495, 30, 1, 0, 0]
    # 333.33 yuan at 3% is 10.00 yuan; three refunds of a third each take back 10.00 in all, not 9.99.
    amount, parts, back, before = 33333, [11111, 11111, 11111], 0, 0
    for part in parts:
        back, before = back + refund_fee(amount, before, part, 300), before + part
    assert back == -fee(amount, 300) == -1000
    assert refund_fee(9900, 0, 9900, 500) == -495 and refund_fee(9900, 0, 1, 500) == 0


def test_months_and_bills():
    assert [next_month("2026-11"), next_month("2026-12")] == ["2026-12", "2027-01"]
    assert month_of(date(2027, 1, 1)) == "2027-01"
    # The first day of a month still waits for the last orders of the month before.
    assert [ready_until(date(2027, 1, 1)), ready_until(date(2027, 1, 2)), ready_until(date(2027, 3, 31))] == ["2026-11", "2026-12", "2027-02"]
    assert bill(9000, 0, 10000) == (9000, "CARRIED") and bill(9000, 9000, 10000) == (18000, "DUE")
    assert bill(-500, 0, 0) == (-500, "CARRIED") and bill(1, 0, 0) == (1, "DUE")
    terms = [{"from_day": date(2026, 6, 1), "rate_bps": 300}, {"from_day": date(2026, 1, 1), "rate_bps": 500}]
    assert term_on(terms, date(2025, 12, 31)) is None and term_on(terms, date(2026, 5, 31))["rate_bps"] == 500 and term_on(terms, date(2026, 6, 1))["rate_bps"] == 300


def test_only_the_owner_sees_money():
    staff, owner = Person("1", "小李", roles=("OPERATIONS", "DATA")), Person("1", "负责人", owner=True)
    for path in (issuer.ADMIN, issuer.ADMIN + "/rule", reporter.ADMIN, reporter.ADMIN + "/run"):
        assert refusal(staff, "GET", path) == "ADMIN_OWNER_REQUIRED" and refusal(owner, "POST", path) is None


PG = os.environ.get("YHC_SETTLEMENT_PG")   # owner role, all migrations, e.g. postgresql://yhcpower_app@127.0.0.1:5544/t


@pytest.mark.skipif(not PG, reason="owned PostgreSQL with all migrations, opt-in")
def test_postgres_contract_report_bill(monkeypatch):
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    monkeypatch.setattr(issuer, "person_of", lambda request: Person("1", "负责人", owner=True))
    monkeypatch.setattr(reporter, "person_of", lambda request: Person("1", "负责人", owner=True))
    codes, grants = [new_code(), new_code(), new_code()], [uuid4(), uuid4(), uuid4()]
    at = lambda month, day: datetime(2026, month, day, 12, tzinfo=BEIJING).isoformat()

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        await db.execute("DELETE FROM fee_entry; DELETE FROM fee_bill; DELETE FROM fee_term; DELETE FROM fee_contract_site; DELETE FROM fee_contract; DELETE FROM fee_party")
        for number, grant in enumerate(grants):
            await db.execute("INSERT INTO data_grant(grant_id,name,code_sha256,code_hint,kinds,provinces) VALUES($1,$2,$3,$4,'{prices}','{CN}')",
                             grant, f"测试站{number}-{grant.hex[:6]}", code_digest(codes[number]), codes[number][-4:])
        app = FastAPI()
        app.include_router(issuer.create_report_router(runtime))
        app.include_router(issuer.create_contract_router(runtime, issuing=True))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
            site = lambda number: {"Authorization": "Bearer " + codes[number]}
            start = await web.get(issuer.ADMIN)
            assert start.json()["contracts"] == [] and {row["id"] for row in start.json()["grants"]} >= {str(grant) for grant in grants}
            # A site without a contract sends nothing and is told so.
            assert (await web.get(issuer.PREFIX + "/account", headers=site(0))).json()["contract"] is None
            assert (await web.post(issuer.PREFIX + "/orders", headers=site(0), json={"orders": []})).status_code == 409
            assert (await web.get(issuer.PREFIX + "/account", headers={"Authorization": "Bearer " + new_code()})).status_code == 401

            # No prices come with the program: the sample needs the rule first.
            rule = start.json()["rule"]
            if not rule["tiers"]:
                assert (await web.post(issuer.ADMIN + "/sample")).json()["detail"] == "FEE_NO_TIERS"
            tiers = [{"name": "甲", "licenceFen": 200000, "rateBps": 400}, {"name": "乙", "licenceFen": 1000000, "rateBps": 200}]
            saved = await web.put(issuer.ADMIN + "/rule", json={"tiers": tiers, "dueDays": 15, "carryFen": 10000, "expectedRevision": rule["revision"]})
            assert saved.json()["rule"]["tiers"] == tiers
            assert (await web.put(issuer.ADMIN + "/rule", json={"tiers": tiers, "dueDays": 15, "carryFen": 10000, "expectedRevision": rule["revision"]})).status_code == 409

            body = {"name": " 某某能源 ", "grantIds": [str(grants[0]), str(grants[1])], "tier": tiers[0], "startsOn": "2026-03-01", "note": ""}
            made = (await web.post(issuer.ADMIN + "/contracts", json=body)).json()["contracts"]
            assert [(row["name"], len(row["sites"]), row["terms"][0]["dueFen"]) for row in made] == [("某某能源", 2, 200000)]
            contract = made[0]["id"]
            # One contract per company, and a site belongs to one contract only.
            assert (await web.post(issuer.ADMIN + "/contracts", json=body)).json()["detail"] == "FEE_CONTRACT_EXISTS"
            assert (await web.post(issuer.ADMIN + "/contracts", json={**body, "name": "别家"})).json()["detail"] == "FEE_SITE_TAKEN"
            assert not await db.fetchval("SELECT count(*) FROM fee_party WHERE name='别家'")

            # Two sites of one company report; a second report of the same order changes nothing.
            first = {"orders": [{"ref": "A1", "amountFen": 9900, "paidAt": at(3, 5)}, {"ref": "A2", "amountFen": 299900, "paidAt": at(3, 31)},
                                {"ref": "OLD", "amountFen": 9900, "paidAt": at(2, 28)}]}
            assert (await web.post(issuer.PREFIX + "/orders", headers=site(0), json=first)).json() == {"booked": 2, "leftOut": 1}
            assert (await web.post(issuer.PREFIX + "/orders", headers=site(0), json=first)).json() == {"booked": 0, "leftOut": 1}
            # The same order number at the other site is another order.
            assert (await web.post(issuer.PREFIX + "/orders", headers=site(1), json={"orders": [{"ref": "A1", "amountFen": 100000, "paidAt": at(3, 9)}]})).json()["booked"] == 1
            assert (await web.post(issuer.PREFIX + "/orders", headers=site(0), json={"orders": [{"ref": "A1", "amountFen": 9900, "paidAt": at(3, 5), "extra": 1}]})).status_code == 422
            running = (await web.get(issuer.ADMIN)).json()["contracts"][0]["running"]
            assert [(row["month"], row["orders"], row["incomeFen"], row["feeFen"], len(row["sites"])) for row in running] == [("2026-03", 3, 409800, 16392, 2)]

            async def close(until):
                connection = await asyncpg.connect(PG)
                try:
                    async with connection.transaction():
                        return await issuer.close_months(connection, __import__("uuid").UUID(contract), until, await issuer.latest_rule(connection))
                finally:
                    await connection.close()
            assert await close("2026-03") == 1 and await close("2026-03") == 0
            # A refund after the bill goes into the next month, at the rate the order was booked with.
            late = {"orders": [{"ref": "A2", "amountFen": 299900, "paidAt": at(3, 31), "refunds": [{"ref": "R1", "amountFen": 299900, "at": at(4, 2)}, {"ref": "R2", "amountFen": 1, "at": at(4, 3)}]},
                               {"ref": "A3", "amountFen": 100000, "paidAt": at(4, 3)}, {"ref": "LATE", "amountFen": 100000, "paidAt": at(3, 30)}]}
            assert (await web.post(issuer.PREFIX + "/orders", headers=site(0), json=late)).json() == {"booked": 3, "leftOut": 1}
            assert await close("2026-05") == 2
            view = (await web.get(issuer.ADMIN)).json()
            bills = {row["month"]: row for row in view["bills"]}
            assert (bills["2026-03"]["totalFen"], bills["2026-03"]["state"], [share["feeFen"] for share in bills["2026-03"]["sites"]]) == (16392, "DUE", [12392, 4000])
            # April: 2,000 yuan in, 2,999 yuan back: less than nothing, so it goes over, and May brings it along.
            assert (bills["2026-04"]["feeFen"], bills["2026-04"]["state"]) == (4000 + 4000 - 11996, "CARRIED")
            assert (bills["2026-05"]["broughtFen"], bills["2026-05"]["state"], bills["2026-05"]["dueOn"]) == (-3996, "CARRIED", None)
            assert await db.fetchval("SELECT sum(fee_fen) FROM fee_entry WHERE contract_id=$1", __import__("uuid").UUID(contract)) == 16392 - 3996

            # Each site sees the bills of its company and its own orders only.
            account = (await web.get(issuer.PREFIX + "/account", headers=site(1))).json()
            assert account["contract"]["name"] == "某某能源" and len(account["bills"]) == 3
            assert [row["ref"] for row in (await web.get(issuer.PREFIX + "/entries/2026-03", headers=site(1))).json()["entries"]] == ["A1"]
            assert len((await web.get(f"{issuer.ADMIN}/contracts/{contract}/entries/2026-03")).json()["entries"]) == 3

            # Paid by transfer, written down by the owner; and taken back when it was a mistake.
            key = bills["2026-03"]["id"]
            paid = (await web.put(f"{issuer.ADMIN}/bills/{key}/payment", json={"paidOn": "2026-04-10", "receipt": "招行 0410"})).json()
            assert [row["state"] for row in paid["bills"] if row["id"] == key] == ["PAID"]
            assert (await web.put(f"{issuer.ADMIN}/bills/{key}/payment", json={})).status_code == 200
            assert (await web.put(f"{issuer.ADMIN}/bills/{bills['2026-04']['id']}/payment", json={"paidOn": "2026-04-10"})).status_code == 404

            # A third site joins; one that reported cannot be taken out, the new one can. The next tier costs the difference.
            joined = (await web.post(f"{issuer.ADMIN}/contracts/{contract}/sites", json={"grantId": str(grants[2])})).json()["contracts"][0]["sites"]
            assert len(joined) == 3
            used, fresh = [row["id"] for row in joined if row["lastReportAt"]][0], [row["id"] for row in joined if not row["lastReportAt"]][0]
            assert (await web.delete(f"{issuer.ADMIN}/contracts/{contract}/sites/{used}")).json()["detail"] == "FEE_SITE_USED"
            assert len((await web.delete(f"{issuer.ADMIN}/contracts/{contract}/sites/{fresh}")).json()["contracts"][0]["sites"]) == 2
            later = (date.today() + timedelta(days=40)).isoformat()
            assert (await web.post(f"{issuer.ADMIN}/contracts/{contract}/terms", json={"fromDay": "2026-04-01", "tier": tiers[1]})).json()["detail"] == "FEE_TERM_PAST"
            terms = (await web.post(f"{issuer.ADMIN}/contracts/{contract}/terms", json={"fromDay": later, "tier": tiers[1]})).json()["contracts"][0]["terms"]
            assert [(row["tier"], row["dueFen"]) for row in terms] == [("乙", 800000), ("甲", 200000)]

            # The sample: an invented company beside the real one, removable, and it never touches real lines.
            shown = (await web.post(issuer.ADMIN + "/sample")).json()
            sample = [row for row in shown["contracts"] if row["sample"]]
            assert len(sample) == 1 and len(sample[0]["sites"]) == 2 and len(sample[0]["terms"]) == 2
            assert len([row for row in shown["bills"] if row["sample"]]) == 3 and all(len(row["sites"]) == 2 for row in shown["bills"] if row["sample"])
            assert sum(share["feeFen"] for row in shown["bills"] if row["sample"] for share in row["sites"]) == sum(row["feeFen"] for row in shown["bills"] if row["sample"])
            gone = (await web.delete(issuer.ADMIN + "/sample")).json()
            assert [row["sample"] for row in gone["contracts"]] == [False] and len(gone["bills"]) == 3

            # The customer's side, talking to the routes above.
            class Receiver:
                class code:
                    read = staticmethod(lambda: codes[0])

                async def state(self):
                    return {"address": "http://t"}
            mine = reporter.Reporter(runtime, Receiver(), client=web)
            sent = []

            async def sql(method, query, *args):
                if query is reporter.ORDERS:
                    sent.append(args)
                    return [] if args[2] != reporter.START else [{"order_id": uuid4(), "amount_fen": 20000, "paid_at": datetime.fromisoformat(at(12, 30)), "refunds": "[]"}]
                connection = await asyncpg.connect(runtime)
                try:
                    return await getattr(connection, method)(query, *args)
                finally:
                    await connection.close()
            monkeypatch.setattr(mine, "_sql", sql)
            await db.execute("UPDATE fee_report_state SET state='{}'")
            await mine.run()
            seen = await mine.view()
            assert seen["error"] is None and seen["contract"]["site"].startswith("测试站0") and seen["reportedAt"] and sent[0][1] == reporter.START
            assert await db.fetchval("SELECT fee_fen FROM fee_entry WHERE amount_fen=20000") == 800
            sent.clear()
            await mine.run()   # The next day: only what is new, with three days of overlap.
            assert sent[0][1] > reporter.START
            # The real query runs against the tables of this version.
            connection = await asyncpg.connect(runtime)
            assert await connection.fetch(reporter.ORDERS, reporter.START, reporter.START, reporter.START, uuid4(), 5) is not None
            await connection.close()
        await db.execute("DELETE FROM fee_entry; DELETE FROM fee_bill; DELETE FROM fee_term; DELETE FROM fee_contract_site; DELETE FROM fee_contract; DELETE FROM fee_party; UPDATE fee_report_state SET state='{}'")
        await db.execute("DELETE FROM data_grant WHERE grant_id=ANY($1)", grants)
        await db.close()
    asyncio.run(run())
