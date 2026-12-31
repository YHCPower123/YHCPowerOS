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
from yhcpower_platform.settlement.rules import BEIJING, back, bill, billable, contract_year, year_of, fee, last_day, month_of, next_month, ready_until, refund_fee, shortfall, term_on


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


def test_the_minimum_counts_from_the_second_contract_year():
    # A contract from March: its years end with February.
    assert [contract_year("2026-03", month) for month in ("2026-02", "2026-03", "2027-01", "2027-02", "2028-02", "2028-03")] == [None, None, None, 1, 2, None]
    assert [back("2028-02", 11), back("2027-01", 1), back("2026-12", 0)] == ["2027-03", "2026-12", "2026-12"]
    assert [last_day("2028-02"), last_day("2026-12")] == [date(2028, 2, 29), date(2026, 12, 31)]
    # A fifth of a 10,000 licence is 2,000: a year with 1,500 booked makes up 500, the first year nothing, a good year nothing.
    assert [shortfall(2, 150000, 1000000, 2000), shortfall(1, 0, 1000000, 2000), shortfall(3, 250000, 1000000, 2000), shortfall(2, -100, 1000000, 2000)] == [50000, 0, 0, 200100]


def test_a_month_waits_until_every_site_had_its_say():
    at = lambda day, hour=0: datetime(2025, 2, day, hour, tzinfo=BEIJING)
    # January: billed once both sites reported in February, or ten days into February at the latest.
    assert billable("2025-01", date(2025, 2, 1), [at(1, 1), at(1, 3)], 10)
    assert not billable("2025-01", date(2025, 2, 5), [at(1, 1), datetime(2025, 1, 31, 23, tzinfo=BEIJING)], 10)
    assert not billable("2025-01", date(2025, 2, 10), [at(1, 1), None], 10) and billable("2025-01", date(2025, 2, 11), [at(1, 1), None], 10)
    assert not billable("2025-01", date(2025, 2, 5), [], 10)
    # A contract entered in June that began in January: ten days from June on, not at once.
    assert not billable("2025-01", date(2025, 6, 10), [None], 10, date(2025, 6, 1)) and billable("2025-01", date(2025, 6, 11), [None], 10, date(2025, 6, 1))
    assert [year_of("2024-03", month) for month in ("2024-02", "2024-03", "2025-02", "2025-03")] == [None, 1, 1, 2]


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


@pytest.mark.skipif(not PG, reason="owned PostgreSQL with all migrations, opt-in")
def test_postgres_minimum_stop_invoice(monkeypatch):
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    monkeypatch.setattr(issuer, "person_of", lambda request: Person("1", "负责人", owner=True))
    code, grant, other = new_code(), uuid4(), uuid4()

    async def run():
        import asyncpg
        from uuid import UUID
        db = await asyncpg.connect(PG)
        wipe = "DELETE FROM fee_entry; DELETE FROM fee_bill; DELETE FROM fee_term; DELETE FROM fee_contract_site; DELETE FROM fee_contract; DELETE FROM fee_party"
        await db.execute(wipe)
        await db.execute("INSERT INTO data_grant(grant_id,name,code_sha256,code_hint,kinds,provinces) VALUES($1,$2,$3,$4,'{prices}','{CN}')", grant, f"保底站-{grant.hex[:6]}", code_digest(code), code[-4:])
        await db.execute("INSERT INTO data_grant(grant_id,name,code_sha256,code_hint,kinds,provinces,active) VALUES($1,$2,$3,'OFF1','{prices}','{CN}',false)", other, f"早已停用-{other.hex[:6]}", code_digest(new_code()))
        app = FastAPI()
        app.include_router(issuer.create_report_router(runtime))
        app.include_router(issuer.create_contract_router(runtime, issuing=True))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
            site = {"Authorization": "Bearer " + code}
            rule = (await web.get(issuer.ADMIN)).json()["rule"]
            tier = {"name": "甲", "licenceFen": 1000000, "rateBps": 400}
            rule = (await web.put(issuer.ADMIN + "/rule", json={"tiers": [tier], "dueDays": 15, "carryFen": 0, "minimumBps": 2000, "stopDays": 30, "expectedRevision": rule["revision"]})).json()["rule"]
            assert (rule["minimumBps"], rule["stopDays"]) == (2000, 30)
            contract = (await web.post(issuer.ADMIN + "/contracts", json={"name": "线下客户", "grantIds": [str(grant)], "tier": tier, "startsOn": "2024-03-15", "note": ""})).json()["contracts"][0]["id"]
            # One order in the second year: 10,000 yuan at 4% is 400 yuan, the minimum of that year is 2,000.
            order = {"ref": "B1", "amountFen": 1000000, "paidAt": datetime(2025, 6, 1, 12, tzinfo=BEIJING).isoformat()}
            assert (await web.post(issuer.PREFIX + "/orders", headers=site, json={"orders": [order]})).json()["booked"] == 1

            async def close(until):
                connection = await asyncpg.connect(PG)
                try:
                    async with connection.transaction():
                        return await issuer.close_months(connection, UUID(contract), until, await issuer.latest_rule(connection))
                finally:
                    await connection.close()
            # The site has not reported after the end of each month yet... it just did, so everything up to now may be billed.
            assert await close("2026-03") == 25 and await close("2026-03") == 0
            lines = await db.fetch("SELECT month,source_ref,fee_fen FROM fee_entry WHERE source='MINIMUM' ORDER BY month")
            # The first year (to February 2025) has none; the second makes up 1,600, a second closing adds nothing.
            assert [tuple(row) for row in lines] == [("2026-02", "Y2", 160000)]
            view = (await web.get(issuer.ADMIN)).json()
            # Months in which nothing happened are not shown as bills.
            assert [(row["month"], row["feeFen"], row["minimumFen"], row["orders"]) for row in view["bills"]] == [("2026-02", 160000, 160000, 0), ("2025-06", 40000, 0, 1)]
            assert all(not row["sites"] for row in view["bills"] if row["month"] == "2026-02")
            mine = (await web.get(issuer.PREFIX + "/entries/2026-02", headers=site)).json()["entries"]
            assert [(row["minimum"], row["feeFen"]) for row in mine] == [(True, 160000)]

            # An order of the second year that arrives after that year was made up: its fee comes off what was made up, so it is not paid twice.
            late = {"ref": "B2", "amountFen": 500000, "paidAt": datetime(2025, 7, 1, 12, tzinfo=BEIJING).isoformat()}
            assert (await web.post(issuer.PREFIX + "/orders", headers=site, json={"orders": [late]})).json()["booked"] == 1
            assert (await web.post(issuer.PREFIX + "/orders", headers=site, json={"orders": [late]})).json()["booked"] == 0
            lines = await db.fetch("SELECT source,month,fee_fen FROM fee_entry WHERE month='2026-04' ORDER BY entry_id")
            assert [tuple(row) for row in lines] == [("MINIMUM", "2026-04", -20000), ("SITE_ORDER", "2026-04", 20000)]

            # A month is not billed before the site reported after its end: a contract that begins in the past is not closed empty within minutes.
            waiting, silent = uuid4(), new_code()
            await db.execute("INSERT INTO data_grant(grant_id,name,code_sha256,code_hint,kinds,provinces) VALUES($1,$2,$3,'WAIT','{prices}','{CN}')", waiting, f"等上报-{waiting.hex[:6]}", code_digest(silent))
            second = [row["id"] for row in (await web.post(issuer.ADMIN + "/contracts", json={"name": "刚签的客户", "grantIds": [str(waiting)], "tier": tier, "startsOn": "2025-01-01", "note": ""})).json()["contracts"] if row["name"] == "刚签的客户"][0]

            async def close_second(day):
                monkeypatch.setattr(issuer, "today", lambda: day)
                connection = await asyncpg.connect(PG)
                try:
                    async with connection.transaction():
                        return await issuer.close_months(connection, UUID(second), "2025-01", await issuer.latest_rule(connection))
                finally:
                    monkeypatch.undo()
                    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
                    monkeypatch.setattr(issuer, "person_of", lambda request: Person("1", "负责人", owner=True))
                    await connection.close()
            # Entered here long after the month ended: the site still gets its days to report.
            await db.execute("UPDATE fee_contract_site SET added_at='2025-02-04 12:00+08' WHERE contract_id=$1", UUID(second))
            assert await close_second(date(2025, 2, 13)) == 0
            await db.execute("UPDATE fee_contract_site SET added_at='2025-01-01 12:00+08' WHERE contract_id=$1", UUID(second))
            assert await close_second(date(2025, 2, 5)) == 0
            old = {"ref": "C1", "amountFen": 100000, "paidAt": datetime(2025, 1, 20, 12, tzinfo=BEIJING).isoformat()}
            assert (await web.post(issuer.PREFIX + "/orders", headers={"Authorization": "Bearer " + silent}, json={"orders": [old]})).json()["booked"] == 1
            assert await close_second(date(2025, 2, 5)) == 1
            assert await db.fetchval("SELECT fee_fen FROM fee_bill WHERE contract_id=$1 AND month='2025-01'", UUID(second)) == 4000
            # A site that stays silent is billed after the longest wait.
            await db.execute("DELETE FROM fee_bill WHERE contract_id=$1", UUID(second))
            await db.execute("UPDATE fee_contract_site SET last_report_at=NULL WHERE contract_id=$1", UUID(second))
            assert await close_second(date(2025, 2, 10)) == 0 and await close_second(date(2025, 2, 11)) == 1

            # Stopping: only by the owner's click, only when a bill is long overdue, and it can be undone.
            assert view["contracts"][0]["canStop"] is False
            assert (await web.post(f"{issuer.ADMIN}/contracts/{contract}/stop")).json()["detail"] == "FEE_NOT_OVERDUE"
            await db.execute("UPDATE fee_bill SET due_on=current_date-31 WHERE month='2025-06' AND contract_id=$1", UUID(contract))
            of = lambda answer: [row for row in answer.json()["contracts"] if row["id"] == contract][0]
            assert of(await web.get(issuer.ADMIN))["canStop"] is True
            # A second site that the owner had switched off before, for another reason.
            await web.post(f"{issuer.ADMIN}/contracts/{contract}/sites", json={"grantId": str(other)})
            stopped = of(await web.post(f"{issuer.ADMIN}/contracts/{contract}/stop"))
            assert stopped["stoppedBy"] == "负责人" and [row["dataActive"] for row in stopped["sites"]] == [False, False]
            assert (await web.post(f"{issuer.ADMIN}/contracts/{contract}/sites", json={"grantId": str(uuid4())})).json()["detail"] == "FEE_CONTRACT_STOPPED"
            # The customer still sees its bills, and that it was stopped.
            assert (await web.get(issuer.PREFIX + "/account", headers=site)).json()["contract"]["stopped"] is True
            again = of(await web.delete(f"{issuer.ADMIN}/contracts/{contract}/stop"))
            # Reopened: only what this stop switched off comes back on.
            assert again["stoppedAt"] is None and {row["hint"]: row["dataActive"] for row in again["sites"]} == {"OFF1": False, code[-4:]: True}

            # What goes on the invoice is typed at the customer's site and read here.
            wrong = await web.put(issuer.PREFIX + "/invoice", headers=site, json={"title": "某某能源有限公司", "taxNo": "123"})
            assert wrong.status_code == 422
            kept = (await web.put(issuer.PREFIX + "/invoice", headers=site, json={"kind": "SPECIAL", "title": " 某某能源有限公司 ", "taxNo": "91440300MA5EXAMPLE", "bank": "某银行"})).json()
            assert kept["contract"]["invoice"]["title"] == "某某能源有限公司"
            assert of(await web.get(issuer.ADMIN))["invoice"]["taxNo"] == "91440300MA5EXAMPLE"
        await db.execute(wipe)
        await db.execute("DELETE FROM data_grant WHERE grant_id=ANY($1)", [grant, other, waiting])
        await db.close()
    asyncio.run(run())


def test_the_payment_message_of_a_bill_never_reaches_the_orders_of_users():
    from types import SimpleNamespace
    from yhcpower_platform.identity_oem.product_commerce import ALIPAY_NOTIFY_PATH, NOTIFY_PATH, create_commerce_router
    asked, settled = [], []

    async def bill(payment):
        asked.append(payment.trade_no)
        return payment.trade_no == "bill"

    async def settle(payment, *, channel):
        settled.append((payment.trade_no, channel))
    said = SimpleNamespace(decode_notification=lambda headers, body: SimpleNamespace(state="SUCCESS", trade_no=body.decode()))
    commerce = SimpleNamespace(providers={"WECHAT": said, "ALIPAY": said}, settle=settle)
    app = FastAPI()
    app.include_router(create_commerce_router(commerce, None, None))

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
            assert (await web.post(NOTIFY_PATH, content="before")).status_code == 204   # A site without 结算中心.
            commerce.other_orders = [bill]
            for order in ("bill", "user"):
                assert (await web.post(NOTIFY_PATH, content=order)).status_code == 204
            assert (await web.post(ALIPAY_NOTIFY_PATH, content="ali")).status_code == 200
    asyncio.run(run())
    assert asked == ["bill", "user"] and settled == [("before", "WECHAT"), ("user", "WECHAT"), ("ali", "ALIPAY")]


@pytest.mark.skipif(not PG, reason="needs YHC_SETTLEMENT_PG")
def test_postgres_a_bill_is_paid_by_scanning(monkeypatch):
    from yhcpower_platform.identity_oem.wechat_native_pay import WechatPayment
    from yhcpower_platform.settlement.pay import BillPay
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    monkeypatch.setattr(issuer, "person_of", lambda request: Person("1", "负责人", owner=True))
    code, grant = new_code(), uuid4()

    class Provider:
        made, answer = [], None

        async def create(self, trade_no, amount_fen, description, *, expires_at=None):
            self.made.append((trade_no, amount_fen, description))
            return "weixin://wxpay/bizpayurl?pr=" + trade_no[:8]

        async def query(self, trade_no):
            return self.answer or WechatPayment(trade_no, "NOTPAY", None, None)

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        wipe = "DELETE FROM fee_entry; DELETE FROM fee_bill; DELETE FROM fee_term; DELETE FROM fee_contract_site; DELETE FROM fee_contract; DELETE FROM fee_party"
        await db.execute(wipe)
        await db.execute("INSERT INTO data_grant(grant_id,name,code_sha256,code_hint,kinds,provinces) VALUES($1,$2,$3,$4,'{prices}','{CN}')", grant, f"扫码站-{grant.hex[:6]}", code_digest(code), code[-4:])
        provider, pay = Provider(), BillPay()
        app = FastAPI()
        app.include_router(issuer.create_report_router(runtime, pay))
        app.include_router(issuer.create_contract_router(runtime, issuing=True))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
            site = {"Authorization": "Bearer " + code}
            tier = {"name": "甲", "licenceFen": 0, "rateBps": 400}
            await web.post(issuer.ADMIN + "/contracts", json={"name": "扫码客户", "grantIds": [str(grant)], "tier": tier, "startsOn": "2025-01-01", "note": ""})
            order = {"ref": "S1", "amountFen": 1000000, "paidAt": datetime(2025, 1, 10, 12, tzinfo=BEIJING).isoformat()}
            await web.post(issuer.PREFIX + "/orders", headers=site, json={"orders": [order]})
            connection = await asyncpg.connect(PG)
            async with connection.transaction():
                contract = await connection.fetchval("SELECT contract_id FROM fee_contract")
                assert await issuer.close_months(connection, contract, "2025-02", await issuer.latest_rule(connection)) == 2
            await connection.close()
            # No merchant account: by transfer only. An empty month and a wrong code have nothing to pay.
            assert (await web.post(issuer.PREFIX + "/bills/2025-01/code", headers=site)).json()["detail"] == "FEE_PAY_UNAVAILABLE"
            pay.provider = provider
            assert (await web.post(issuer.PREFIX + "/bills/2025-01/code", headers={"Authorization": "Bearer " + new_code()})).status_code == 401
            assert (await web.post(issuer.PREFIX + "/bills/2025-03/code", headers=site)).json()["detail"] == "FEE_BILL_UNKNOWN"
            first = (await web.post(issuer.PREFIX + "/bills/2025-01/code", headers=site)).json()
            assert first["amountFen"] == 40000 and first["qrImage"].startswith("data:image/svg+xml;base64,")
            # Asked again: the same code, no second order at the payment company.
            assert (await web.post(issuer.PREFIX + "/bills/2025-01/code", headers=site)).json() == first and len(provider.made) == 1
            trade, amount, said = provider.made[0]
            assert (amount, said) == (40000, "技术服务费 2025-01")
            # Not paid yet.
            bills = (await web.post(issuer.PREFIX + "/bills/2025-01/check", headers=site)).json()["bills"]
            assert [row["state"] for row in bills if row["month"] == "2025-01"] == ["DUE"]
            settle = pay.settles(runtime)
            paid = WechatPayment(trade, "SUCCESS", 40000, "4200001", datetime(2025, 2, 3, 9, tzinfo=BEIJING))
            # Another order is not ours; a wrong amount is refused; the right one is booked once.
            assert await settle(WechatPayment(uuid4().hex, "SUCCESS", 40000, "4200009")) is False
            with pytest.raises(Exception) as refused:
                await settle(WechatPayment(trade, "SUCCESS", 39999, "4200001"))
            assert refused.value.detail == "PAYMENT_ORDER_MISMATCH"
            assert await settle(paid) is True and await settle(paid) is True
            bill = await db.fetchrow("SELECT state,paid_on,receipt,changed_by FROM fee_bill WHERE month='2025-01'")
            assert tuple(bill) == ("PAID", date(2025, 2, 3), "微信 4200001", "扫码付款")
            assert (await web.post(issuer.PREFIX + "/bills/2025-01/code", headers=site)).json()["detail"] == "FEE_BILL_NOT_DUE"
            # The message got lost: asking finds the payment.
            await db.execute("UPDATE fee_bill SET state='DUE',paid_on=NULL,receipt='' WHERE month='2025-01'; DELETE FROM fee_bill_payment")
            await web.post(issuer.PREFIX + "/bills/2025-01/code", headers=site)
            provider.answer = WechatPayment(provider.made[1][0], "SUCCESS", 40000, "4200002", datetime(2025, 2, 4, 9, tzinfo=BEIJING))
            bills = (await web.post(issuer.PREFIX + "/bills/2025-01/check", headers=site)).json()["bills"]
            assert [(row["state"], row["paidOn"]) for row in bills if row["month"] == "2025-01"] == [("PAID", "2025-02-04")]
        await db.execute(wipe)
        await db.execute("DELETE FROM data_grant WHERE grant_id=$1", grant)
        await db.close()
    asyncio.run(run())
