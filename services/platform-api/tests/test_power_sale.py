import asyncio
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import json
import os
import re
from types import SimpleNamespace
from uuid import UUID, uuid4

from fastapi import FastAPI
import httpx
import pytest

from yhcpower_platform.identity_oem.account_routes import is_account_consumer_request
from yhcpower_platform.identity_oem.product_web_login import SALE
from yhcpower_platform.power_sale import rules
from yhcpower_platform.power_sale.prices import PublishedPrices
from yhcpower_platform.power_sale.routes import SHARES, create_power_sale_router
from yhcpower_platform.projects import routes as projects
from yhcpower_platform.settlement.rules import back, last_day, month_of, next_month, today

PG = os.environ.get("YHC_TEAMS_PG")
CHINA = timezone(timedelta(hours=8))
# Invented numbers: valley until 8, peak until 20, flat afterwards.
DAY = [{"dayTypeCode": "ALL_DAYS", "startMinute": a * 60, "endMinute": b * 60, "tierCode": tier} for a, b, tier in ((0, 8, "VALLEY"), (8, 20, "PEAK"), (20, 24, "FLAT"))]
KEY = {"userCategory": "示例用电", "userType": "示例类别", "voltageLevel": "示例电压", "billingMode": "示例制", "priceComponent": None, "taxIncluded": True}
RATES = {"PEAK": "1.2", "FLAT": "0.8", "VALLEY": "0.4"}


def year_of(day=DAY):
    return [{**row, "month": month} for month in range(1, 13) for row in day]


def test_the_three_ways_to_price_and_what_is_missing():
    published = {"hand": {}, "published": RATES}
    used = {"PEAK": 1_000_000, "VALLEY": 500_000}
    discount = {"mode": "DISCOUNT", "discounts": {"ALL": 8500}}
    done = rules.work_out(discount, used, 0, published)
    assert [(row["tier"], row["fen"], row["priceFrom"]) for row in done["lines"]] == [("PEAK", 102000, "PUBLISHED"), ("VALLEY", 17000, "PUBLISHED")] and done["totalFen"] == 119000
    each = rules.work_out({"mode": "DISCOUNT", "discounts": {"PEAK": 9000, "VALLEY": 10000}}, used, 0, published)
    assert each["totalFen"] == 108000 + 20000
    assert rules.work_out({"mode": "FIXED", "fixedPrice": "0.6123", "discounts": {}}, used, 0, {})["totalFen"] == 91845   # 1500 kWh, rounded once.
    saving = rules.work_out({"mode": "SAVING", "savingBps": 7000, "discounts": {}}, used, 0, published)
    assert (saving["savedFen"], saving["totalFen"]) == (140000, 98000)
    # Sold to the grid is a line of its own.
    more = rules.work_out({**discount, "surplusPrice": "0.35"}, used, 200_000, published)
    assert more["surplus"] == {"wh": 200_000, "price": "0.35", "fen": 7000} and more["totalFen"] == 126000
    # A typed price goes first; without any price the bill says which one it needs.
    assert rules.work_out(discount, used, 0, {"hand": {"PEAK": "1"}, "published": RATES})["lines"][0]["priceFrom"] == "HAND"
    lost = rules.work_out(discount, used, None, {"hand": {}, "published": {"PEAK": "1.2", "FLAT": "1"}})
    assert (lost["missing"], lost["totalFen"]) == (["PRICE:VALLEY"], None)
    assert rules.work_out(discount, None, None, published)["missing"] == ["KWH"]
    # One total: every period must have the same discount, and a list with one price serves all.
    assert rules.work_out({"mode": "DISCOUNT", "discounts": {"PEAK": 9000, "VALLEY": 8000}}, {"ALL": 1000}, 0, {"hand": {"ALL": "1"}})["missing"] == ["PERIODS"]
    assert rules.work_out(discount, {"ALL": 100_000}, 0, {"published": {"FLAT": "0.7"}})["totalFen"] == 5950


def test_the_ledger_is_divided_into_the_periods():
    tiers = rules.day_tiers(year_of(), 11)
    assert (tiers[479], tiers[480], tiers[1439]) == ("VALLEY", "PEAK", "FLAT")
    assert rules.day_tiers(year_of(DAY[:2]), 11) is None and rules.day_tiers([{**row, "dayTypeCode": "WORKDAY"} for row in year_of()], 11) is None
    start = int(datetime(2026, 11, 1, tzinfo=CHINA).timestamp())
    line = lambda seq, a, b, pv, out: {"seq": seq, "from": start + a * 60, "to": start + b * 60, "meters": {"PV": [100, 100 + pv], "OUT": [7, 7 + out]}}
    records = [line(1, 465, 480, 1000, 0), line(2, 480, 495, 4000, 1000), line(3, 1170, 1230, 3001, 0)]   # The last one lies half in the flat period.
    found = rules.month_energy(records, tiers, start, start + 86400)
    assert found["used"] == {"VALLEY": 1000, "PEAK": 4501, "FLAT": 1500} and (found["surplus"], found["spreadWh"], found["lastSeq"]) == (1000, 3001, 3)
    assert found["missingMinutes"] == 1440 - 90 and not found["unclear"]
    assert rules.month_energy(records, None, start, start + 86400)["used"] == {"ALL": 7001}
    assert rules.month_energy([line(1, 0, 15, 0, 5000)], tiers, start, start + 86400)["unclear"]
    assert rules.month_energy([], tiers, start, start) is None and rules.month_energy([{"meters": {"IN": [0, 1]}}], tiers, start, start) is None


def test_shares_add_up_and_versions_follow_their_days():
    for amount in (1, 100, 99_999, 12_345_678_901):
        parts = rules.split(amount, [("a", 3333), ("b", 3333), ("c", 3334)])
        assert sum(fen for _, fen in parts) == amount and max(abs(fen - amount * weight / 10000) for (_, fen), weight in zip(parts, (3333, 3333, 3334))) < 1
    assert rules.split(-10, [("a", 1), ("b", 2)]) == [("a", -3), ("b", -7)]
    parties, cuts = [{"party": "a", "bps": 6000}, {"party": "b", "bps": 4000}], [{"name": "还贷", "fen": 5000}, {"name": "运维费", "bps": 500}]
    assert rules.allot(10001, parties, cuts, {}) == [(None, "还贷", 5000), (None, "运维费", 500), ("a", None, 2701), ("b", None, 1800)]
    # The second receipt of the month: the fixed part was reached with the first one.
    assert rules.allot(1000, parties, cuts, {"还贷": 5000}) == [(None, "运维费", 50), ("a", None, 570), ("b", None, 380)]
    assert rules.allot(3000, parties, cuts, {}) == [(None, "还贷", 3000)]
    versions = [{"from_day": date(2026, 1, 15), "id": 1}, {"from_day": date(2026, 3, 1), "id": 2}, {"from_day": date(2026, 3, 1), "id": 3}, {"from_day": date(2026, 4, 2), "id": 4}]
    assert [getattr(rules.agreement_for(versions, month), "get", lambda _: None)("id") for month in ("2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05")] == [None, 1, 1, 3, 3, 4]


def test_the_apps_reach_the_bills_and_nothing_else():
    a, b = str(uuid4()), str(uuid4())
    base = f"/api/v2/account/projects/{a}/sale"
    yes = [("GET", ""), ("GET", "/prices/2026-11"), ("POST", "/agreements"), ("POST", "/bills"), ("GET", f"/bills/{b}"), ("PUT", f"/bills/{b}"), ("POST", f"/bills/{b}/state"), ("PUT", f"/bills/{b}/invoice"),
           ("POST", f"/bills/{b}/receipts"), ("POST", f"/bills/{b}/receipts/{a}/back"), ("POST", "/shares"), ("POST", f"/parties/{b}/code"), ("DELETE", f"/parties/{b}/link"), ("POST", f"/parties/{b}/payouts"), ("POST", f"/parties/{b}/payouts/{a}/back")]
    no = [("DELETE", ""), ("DELETE", f"/bills/{b}"), ("PUT", "/agreements"), ("DELETE", f"/bills/{b}/receipts/{a}"), ("GET", "/prices/x"), ("POST", f"/parties/{b}"), ("GET", "/bills"), ("POST", f"/bills/{b}"), ("GET", "s")]
    calls = lambda rows: [(method, base + tail) for method, tail in rows]
    asks = lambda method, path: is_account_consumer_request(SimpleNamespace(method=method, url=SimpleNamespace(path=path)))
    for method, path in calls(yes) + [("GET", SHARES), ("POST", SHARES + "/look"), ("POST", SHARES + "/accept")]:
        assert asks(method, path) and SALE.fullmatch(f"{method} {path}"), (method, path)
    for method, path in calls(no) + [("DELETE", SHARES), ("POST", SHARES), ("POST", SHARES + "/other")]:
        assert not asks(method, path) and not SALE.fullmatch(f"{method} {path}"), (method, path)


def test_the_published_prices_of_a_place_are_found_in_the_catalogue():
    """With the selection of the real catalogue service on made-up regions."""
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    from yhcpower_platform.catalog_runtime.service import CatalogService
    uid = lambda number: f"00000000-0000-4000-8000-{number:012d}"

    def record(category, number, release, data, schema_version="1.0.0"):
        begun = "2025-01-01T00:00:00Z"
        return {"release": {"contractVersion": "1.0.0", "categoryCode": category, "objectId": uid(number), "releaseId": uid(release), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED",
                            "validFrom": begun, "validTo": None, "sourceRefs": [{"sourceId": uid(900), "sourceTypeCode": "SYNTHETIC_SOURCE", "locator": "synthetic://sale-test"}], "createdAt": begun, "createdBy": uid(901),
                            "publishedAt": begun, "publishedBy": uid(901), "schemaVersion": schema_version, **({"businessMonth": "2025-01"} if category == "REGION_PRICE_AREA_BINDING" else {})}, "data": data}

    async def scenario():
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        for number, code, level, parent in ((1, "CN", "COUNTRY", None), (2, "CN_P_44", "PROVINCE", 101)):
            await repository.save("geo-grid", record("ADMIN_REGION", number, 100 + number, dict(regionCode=code, displayName=code, level=level, parentRegionReleaseId=uid(parent) if parent else None, active=True)))
        await repository.save("geo-grid", record("PRICE_AREA", 11, 111, {"priceAreaCode": "CN_GD", "displayName": "示例价区"}))
        await repository.save("geo-grid", record("REGION_PRICE_AREA_BINDING", 21, 121, {"regionObjectId": uid(2), "gridAreaObjectId": None, "priceAreaObjectId": uid(11), "coverageType": "PROVINCE_DEFAULT", "isDefault": True}, "2.0.0"))
        for number, code, level, parent in ((30, "CN_C_4401", "CITY", 102), (31, "CN_D_440104000000", "COUNTY", 130)):
            await repository.save("geo-grid", record("ADMIN_REGION", number, 100 + number, dict(regionCode=code, displayName=code, level=level, parentRegionReleaseId=uid(parent), active=True)))
        prices = PublishedPrices(service)
        assert await prices._place("440104") == {"province_object_id": uid(2), "city_object_id": uid(30), "county_object_id": uid(31)}
        # A county that the catalogue does not know counts as its city, an unknown city as its province.
        assert (await prices._place("440199"))["city_object_id"] == uid(30) and await prices._place("449900") == {"province_object_id": uid(2), "city_object_id": None, "county_object_id": None}
        assert await prices._place("990000") is None
        assert await prices._area("tou-plans", await prices._place("440104"), "2026-08") == uid(11)
        assert await prices.month("440104", "2026-08") == await prices.month(None, "2026-08") == await prices.month("990000", "2026-08") == {"periods": None, "choices": []}

        async def one(kind, area, month, **more):
            assert (kind, area) == ("tou-plans", uid(11))
            return {"status": "RESOLVED", "record": {"data": {"periods": year_of()}}}

        async def many(area, **more):
            return {"items": [{"status": "RESOLVED", "dimensions": KEY, "record": {"release": {"releaseId": "r1"}, "data": {"rates": [{"tierCode": "PEAK", "energyPrice": Decimal("1.2")}, {"tierCode": "FLAT", "energyPrice": None}]}}},
                              {"status": "STOPPED", "dimensions": KEY, "record": None}]}
        service.select_price_area_effective, service.read_current_tariff_range = one, many

        async def area(kind, place, month):
            return uid(11)
        prices._area = area
        found = await prices.month("440104", "2026-08")
        assert found["choices"] == [{"key": KEY, "rates": {"PEAK": "1.2"}, "release": "r1"}] and {row["month"] for row in found["periods"]} == {8}
    asyncio.run(scenario())


class Accounts:
    async def authenticate(self, request):
        value = request.headers.get("authorization")
        return {"userId": value} if value else None


class Prices:
    rates = dict(RATES)

    async def month(self, region, month):
        if region != "440104":
            return {"periods": None, "choices": []}
        return {"periods": [row for row in year_of() if row["month"] == int(month[5:])], "choices": [{"key": KEY, "rates": dict(self.rates), "release": "r1"}] if self.rates else []}


@pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")
def test_postgres_bills_receipts_and_shares(monkeypatch, caplog):
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    owner, chief, helper, investor, stranger = people = [uuid4() for _ in range(5)]
    last = back(month_of(today()), 1)            # The last finished month.
    before, early = back(last, 1), back(last, 2)
    prices = Prices()

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        for number, person in enumerate(people):
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,$3,'x','ACTIVE')", person, f"s{person.hex[:20]}", f"电费测试{number}")
            await db.execute("INSERT INTO product_mini_member(user_id,open_id) VALUES($1,$2)", person, f"open-{person.hex}")
        team = await db.fetchval("INSERT INTO team(name,owner_user_id) VALUES('电费测试队',$1) RETURNING team_id", chief)
        await db.execute("INSERT INTO team_member(user_id,team_id,role) VALUES($1,$4,'OWNER'),($2,$4,'MEMBER'),($3,$4,'MEMBER')", chief, owner, helper, team)
        project = await db.fetchval("INSERT INTO platform_project(project_code,name,kind,owner_user_id,team_id,region_code) VALUES($1,'五号厂房','CI',$2,$3,'440104') RETURNING project_id", f"YP{uuid4().int % 10**8:08d}", owner, team)
        await db.execute("INSERT INTO project_stage(project_id,stage) VALUES($1,'ASSET')", project)
        # Two days of the ledger: 100 kWh made and 20 sold at noon, 10 kWh in the valley.
        key = uuid4().hex[:16]
        await db.execute("INSERT INTO power_key(key_id,project_id,algorithm,public_key) VALUES($1,$2,'Ed25519',$3)", key, project, "a" * 64)

        async def write(seq, moment, pv, out, replaces=None):
            start = int(moment.timestamp())
            body = {"seq": seq, "from": start, "to": start + 900, "meters": {"PV": [0, pv], "OUT": [0, out]}}
            await db.execute("INSERT INTO power_entry(project_id,seq,day,start_at,end_at,replaces,body,fingerprint,key_id,signature) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
                             project, seq, moment.date(), moment, moment + timedelta(minutes=15), replaces, json.dumps(body), uuid4().hex * 2, key, "b" * 128)
        first = datetime.fromisoformat(last + "-01T00:00:00+08:00")
        await write(1, first + timedelta(hours=12), 999_999, 0)
        await write(2, first + timedelta(hours=12), 100_000, 20_000, replaces=1)   # A correction counts, what it replaces does not.
        await write(3, first + timedelta(days=1, hours=6), 10_000, 0)
        app = FastAPI()
        app.include_router(create_power_sale_router(runtime, Accounts(), None, prices))
        app.include_router(projects.create_project_router(runtime, Accounts()))
        sale = f"{projects.PATH}/{project}/sale"
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
                async def ask(person, method="GET", tail="", body=None, base=sale):
                    answer = await web.request(method, base + tail, json=body, headers={"Authorization": str(person)})
                    return answer.json() if answer.status_code == 200 else answer.json()["detail"]
                terms = {"fromDay": early + "-15", "userName": "示例工厂", "userContact": "示例联系人", "mode": "DISCOUNT", "discounts": {"ALL": 8000}, "priceKey": KEY, "surplusPrice": "0.35", "billDay": 1, "payDays": 10,
                         "account": {"bank": "示例银行", "name": "示例公司", "number": "SAMPLE-ACCOUNT-1"}}
                # Who may: the owner and who manages the team write, the team reads, nobody else knows the project.
                assert await ask(helper, "POST", "/agreements", terms) == "BUILD_SALE_NOT_ALLOWED" and await ask(stranger) == await ask(stranger, "POST", "/agreements", terms) == "PROJECT_UNKNOWN"
                assert await ask(owner, "POST", "/bills", {"month": last}) == "BUILD_SALE_NO_AGREEMENT"
                assert (await ask(owner, "GET", "/prices/" + last))["choices"] == [{"key": KEY, "rates": RATES}]
                begun = await ask(owner, "POST", "/agreements", terms)
                assert begun["agreements"][0]["surplusPrice"] == "0.35" and begun["waiting"] == [early, before, last]
                assert await db.fetchval("SELECT late FROM project_stage WHERE project_id=$1 AND stage='RUN'", project)   # Opened by the agreement, after a later stage.
                seen = await ask(helper)
                assert not seen["canChange"] and seen["agreements"][0]["accountHidden"] == "MEMBER" and "SAMPLE-ACCOUNT" not in str(seen)   # A plain member.
                assert (await ask(chief))["agreements"][0]["account"]["number"] == "SAMPLE-ACCOUNT-1"
                for wrong in ({"mode": "FIXED"}, {"discounts": {"ALL": 8000, "PEAK": 9000}}, {"discounts": {}}, {"billDay": 31}):
                    assert isinstance(await ask(owner, "POST", "/agreements", {**terms, **wrong}), list)
                # A bill from the ledger and the published prices.
                assert await ask(owner, "POST", "/bills", {"month": month_of(today())}) == "BUILD_SALE_MONTH_OPEN"
                bill = (await ask(owner, "POST", "/bills", {"month": last}))["bill"]
                body = bill["body"]
                assert [(row["tier"], row["wh"], row["fen"]) for row in body["lines"]] == [("PEAK", 80_000, 7680), ("VALLEY", 10_000, 320)] and body["surplus"]["fen"] == 700 and bill["totalFen"] == 8700
                assert (body["energy"]["from"], body["energy"]["lastSeq"], body["byHand"], body["pricesPublished"]) == ("LEDGER", 3, False, True) and body["energy"]["missingMinutes"] > 0
                assert await ask(owner, "POST", "/bills", {"month": last}) == "BUILD_SALE_BILL_EXISTS"
                one = f"/bills/{bill['id']}"
                assert "SAMPLE-ACCOUNT" not in str(await ask(helper, "GET", one)) and "SAMPLE-ACCOUNT-1" in str(await ask(chief, "GET", one)) and "accountOwner" not in body
                assert await ask(owner, "POST", one + "/receipts", {"amountFen": 1, "day": today().isoformat()}) == "BUILD_SALE_STATE"
                bill = (await ask(chief, "POST", one + "/state", {"state": "ISSUED"}))["bill"]
                assert (bill["state"], bill["dueOn"], bill["openFen"]) == ("ISSUED", (today() + timedelta(days=10)).isoformat(), 8700)
                # New prices, a new agreement and new records change nothing on a bill that is out.
                prices.rates = {"PEAK": "9", "FLAT": "9", "VALLEY": "9"}
                await write(4, first + timedelta(days=2, hours=12), 50_000, 0)
                await ask(owner, "POST", "/agreements", {**terms, "discounts": {"ALL": 5000}, "fromDay": last + "-01"})
                assert await ask(owner, "PUT", one, {}) == "BUILD_SALE_BILL_FIXED" and (await ask(helper, "GET", one))["bill"]["body"] == body
                with pytest.raises(asyncpg.RaiseError):
                    await db.execute("UPDATE sale_bill SET total_fen=1 WHERE bill_id=$1", UUID(bill["id"]))
                # The user answers.
                assert await ask(owner, "POST", one + "/state", {"state": "DISPUTED"}) == "BUILD_SALE_NOTE"
                await ask(owner, "POST", one + "/state", {"state": "DISPUTED", "note": "电量要核对"})
                # Void and made anew, now by the newer agreement and prices.
                await ask(owner, "POST", one + "/state", {"state": "VOID", "note": "重开"})
                assert await ask(owner, "POST", one + "/state", {"state": "ISSUED"}) == "BUILD_SALE_STATE"
                again = (await ask(owner, "POST", "/bills", {"month": last}))["bill"]
                assert again["totalFen"] == 130 * 450 + 10 * 450 + 700
                assert [row["state"] for row in (await ask(owner))["bills"]] == ["DRAFT", "VOID"] or [row["state"] for row in (await ask(owner))["bills"]] == ["VOID", "DRAFT"]
                assert [row["state"] for row in (await ask(owner, "GET", one))["bill"]["events"]] == ["DRAFT", "ISSUED", "DISPUTED", "VOID"]
                # No ledger and no published price: typed by hand, and the bill says so.
                prices.rates = {}
                hand = (await ask(owner, "POST", "/bills", {"month": before}))["bill"]
                two = f"/bills/{hand['id']}"
                assert hand["totalFen"] is None and hand["body"]["missing"] == ["KWH", "SURPLUS"] and await ask(owner, "POST", two + "/state", {"state": "ISSUED"}) == "BUILD_SALE_INCOMPLETE"
                hand = (await ask(owner, "PUT", two, {"kwh": {"PEAK": "1000.5", "VALLEY": "200"}, "surplusKwh": "0", "prices": {"PEAK": "1"}}))["bill"]
                assert hand["body"]["missing"] == ["PRICE:VALLEY"]
                hand = (await ask(owner, "PUT", two, {"kwh": {"ALL": "1000"}, "surplusKwh": "0", "prices": {"ALL": "1.25"}}))["bill"]
                assert (hand["totalFen"], hand["byHand"], hand["body"]["lines"][0]["priceFrom"], hand["body"]["energy"]) == (100_000, True, "HAND", {"from": "HAND"})
                await ask(owner, "POST", two + "/state", {"state": "ISSUED"})
                await ask(owner, "POST", two + "/state", {"state": "CONFIRMED"})
                # Money received before the shares were written down is divided when they are.
                half = (await ask(owner, "POST", two + "/receipts", {"amountFen": 40_001, "day": today().isoformat(), "note": "第一笔"}))
                assert half["bill"]["openFen"] == 59_999 and half["unsplitFen"] == 40_001
                assert await ask(owner, "POST", two + "/receipts", {"amountFen": 60_000, "day": today().isoformat()}) == "BUILD_SALE_TOO_MUCH"
                assert await ask(owner, "POST", two + "/receipts", {"amountFen": 1, "day": (today() + timedelta(days=1)).isoformat()}) == "BUILD_SALE_DAY"
                assert await ask(owner, "POST", two + "/state", {"state": "VOID"}) == "BUILD_SALE_HAS_RECEIPTS"
                shares = {"fromDay": early + "-01", "parties": [{"name": "甲方", "bps": 3333}, {"name": "乙方", "bps": 3333}, {"name": "丙方", "bps": 3334}], "deductions": [{"name": "还贷", "fen": 10_000}, {"name": "运维费", "bps": 100}]}
                assert isinstance(await ask(owner, "POST", "/shares", {**shares, "parties": shares["parties"][:2]}), list) and await ask(helper, "POST", "/shares", shares) == "BUILD_SALE_NOT_ALLOWED"
                split = await ask(owner, "POST", "/shares", shares)
                sums = lambda answer: {(row["party"] and next(one["name"] for one in answer["parties"] if one["id"] == row["party"])) or row["deduction"]: row["fen"] for row in answer["split"]}
                assert sums(split) == {"还贷": 10_000, "运维费": 400, "甲方": 9866, "乙方": 9866, "丙方": 9869} and split["unsplitFen"] == 0
                rest = await ask(owner, "POST", two + "/receipts", {"amountFen": 59_999, "day": today().isoformat()})
                assert sum(sums(rest).values()) == 100_000 and sums(rest)["还贷"] == 10_000 and rest["years"][-1]["receivedFen"] == 100_000
                # A newer version of the shares touches the months from its day on, not what was booked.
                named = {row["name"]: row["id"] for row in rest["parties"]}
                await ask(owner, "POST", "/shares", {"fromDay": last + "-01", "parties": [{"id": named["甲方"], "name": "甲方", "bps": 10000}]})
                assert sums(await ask(owner)) == sums(rest)
                three = f"/bills/{again['id']}"
                await ask(owner, "POST", three + "/state", {"state": "ISSUED"})
                newer = await ask(owner, "POST", three + "/receipts", {"amountFen": 500, "day": today().isoformat()})
                assert [(row["month"], row["fen"]) for row in newer["split"] if row["month"] == last] == [(last, 500)]
                # A wrong receipt is taken back with all that it brought; both lines stay.
                wrong = next(row for row in newer["bill"]["receipts"])
                undone = await ask(owner, "POST", f"{three}/receipts/{wrong['id']}/back", {"note": "记错了"})
                assert [row["fen"] for row in undone["bill"]["receipts"]] == [500, -500] and not [row for row in undone["split"] if row["month"] == last]
                assert await ask(owner, "POST", f"{three}/receipts/{wrong['id']}/back", {}) == "BUILD_SALE_UNKNOWN"
                # Paid out to a party, never more than is due.
                line = f"/parties/{named['乙方']}"
                due = next(row for row in undone["parties"] if row["name"] == "乙方")["dueFen"]
                assert await ask(owner, "POST", line + "/payouts", {"amountFen": due + 1, "day": today().isoformat()}) == "BUILD_SALE_TOO_MUCH"
                paid = await ask(owner, "POST", line + "/payouts", {"amountFen": due, "day": today().isoformat(), "note": "转账"})
                assert next(row for row in paid["parties"] if row["name"] == "乙方")["paidFen"] == due
                returned = await ask(owner, "POST", f"{line}/payouts/{paid['payouts'][0]['id']}/back", {})
                assert next(row for row in returned["parties"] if row["name"] == "乙方")["paidFen"] == 0
                await ask(owner, "POST", line + "/payouts", {"amountFen": 5, "day": today().isoformat()})
                # A 出资方 links its account and sees its own lines and the bills: no other party, no account, no contact.
                code = (await ask(owner, "POST", line + "/code"))["invite"]["code"]
                assert code not in str(await ask(owner)) and code not in str([dict(row) for row in await db.fetch("SELECT * FROM sale_party")])
                other = lambda person, tail="", body=None: ask(person, "POST" if body else "GET", tail, body, SHARES)
                assert await other(stranger) == {"shares": []} and await other(investor, "/look", {"code": "ABCDEFGHJK"}) == "BUILD_SALE_CODE_UNKNOWN"
                assert await other(owner, "/accept", {"code": code}) == "BUILD_SALE_LINKED"
                assert (await other(investor, "/look", {"code": code}))["found"] == {"project": "五号厂房", "party": "乙方"}
                (mine,) = (await other(investor, "/accept", {"code": code}))["shares"]
                assert (mine["party"], mine["dueFen"], mine["paidFen"], mine["bps"]) == ("乙方", due, 5, None) and {row["month"] for row in mine["bills"]} == {last, before}
                assert not re.search("SAMPLE-ACCOUNT|示例联系人|甲方|丙方|还贷", str(mine)) and await other(stranger, "/accept", {"code": code}) == "BUILD_SALE_CODE_UNKNOWN"
                assert await ask(investor) == await ask(investor, "GET", two) == "PROJECT_UNKNOWN"
                assert await ask(owner, "POST", line + "/code") == "BUILD_SALE_LINKED"
                await ask(owner, "DELETE", line + "/link")
                assert await other(investor) == {"shares": []}
                # Not paid in time: among what is due in the list of projects, and in the message of the day.
                await db.execute("ALTER TABLE sale_bill DISABLE TRIGGER sale_bill_fixed")
                await db.execute("UPDATE sale_bill SET due_on=$2 WHERE bill_id=$1", UUID(again["id"]), today() - timedelta(days=1))
                await db.execute("ALTER TABLE sale_bill ENABLE TRIGGER sale_bill_fixed")
                assert [row["overdue"] for row in (await ask(owner))["bills"] if row["id"] == again["id"]] == [True]
                listed = (await ask(owner, base=projects.PATH))["dues"]
                assert [(row["kind"], row["days"]) for row in listed] == [("BILL", -1)] and listed[0]["title"].endswith("电费未收齐")
                await db.execute("UPDATE project_due_job SET last_day='2000-01-01'")
                await db.execute("SELECT public.project_due_remind($1)", datetime.combine(today(), datetime.min.time(), CHINA) + timedelta(hours=12))
                assert await db.fetchval("SELECT title FROM user_message WHERE user_id=$1", owner) == "电费已到期"
                # Another owner: the old account goes on no new bill before somebody looked at it.
                invoice = await ask(owner, "PUT", three + "/invoice", {"invoiced": True, "note": "已寄出"})
                assert invoice["bill"]["invoicedOn"] == today().isoformat()
                await db.execute("UPDATE platform_project SET owner_user_id=$2 WHERE project_id=$1", project, chief)
                after = await ask(chief)
                assert after["accountOld"] and {row["accountHidden"] for row in after["agreements"]} == {"OWNER_BEFORE"} and after["agreements"][0]["userName"] == "示例工厂"
                # Everything from before stays to be read by the new side, the account of the owner before does not (here that one is still in the team).
                for person in (chief, helper, owner):
                    for tail in ("", one, two, three):
                        assert "SAMPLE-ACCOUNT" not in str(await ask(person, "GET", tail))
                assert (await ask(chief, "GET", two))["bill"]["body"]["agreement"]["accountHidden"] == "OWNER_BEFORE" and (await ask(chief, "GET", two))["bill"]["totalFen"] == 100_000
                old = (await ask(chief, "POST", "/bills", {"month": early}))["bill"]
                await ask(chief, "PUT", f"/bills/{old['id']}", {"kwh": {"ALL": "10"}, "surplusKwh": "0", "prices": {"ALL": "1"}})
                assert await ask(chief, "POST", f"/bills/{old['id']}/state", {"state": "ISSUED"}) == "BUILD_SALE_ACCOUNT_OLD"
                await ask(chief, "POST", "/agreements", {**terms, "fromDay": today().isoformat(), "account": {"number": "SAMPLE-ACCOUNT-2"}})
                assert (await ask(chief, "POST", f"/bills/{old['id']}/state", {"state": "ISSUED"}))["bill"]["body"]["agreement"]["account"]["number"] == "SAMPLE-ACCOUNT-2"
                now = f"/bills/{old['id']}"   # Out with the account of now, under terms from before: the team may read it, and the older ones stay hidden.
                assert "SAMPLE-ACCOUNT-2" in str(await ask(helper, "GET", now)) and "SAMPLE-ACCOUNT-1" not in str(await ask(helper, "GET", now)) + str(await ask(chief)) and "SAMPLE-ACCOUNT" not in str(await ask(helper))
                # Out of service: read only.
                await db.execute("UPDATE platform_project SET retired_on=current_date WHERE project_id=$1", project)
                assert await ask(chief, "POST", "/agreements", terms) == "PROJECT_RETIRED" and (await ask(chief))["retired"] and not (await ask(chief))["canChange"]
                assert "SAMPLE-ACCOUNT" not in caplog.text and "示例工厂" not in caplog.text
                # What the program may do in the database: nothing of the money lines can be changed or removed.
                async with asyncpg.create_pool(runtime, min_size=1, max_size=1) as pool:
                    for statement in ("UPDATE sale_receipt SET amount_fen=1", "DELETE FROM sale_receipt", "UPDATE sale_agreement SET pay_days=1", "DELETE FROM sale_bill", "UPDATE sale_due SET amount_fen=1", "UPDATE sale_payout SET amount_fen=1"):
                        with pytest.raises(asyncpg.InsufficientPrivilegeError):
                            await pool.execute(statement)
        finally:
            await db.execute("DELETE FROM user_message WHERE user_id=ANY($1)", people)
            await db.execute("ALTER TABLE power_entry DISABLE TRIGGER USER")
            await db.execute("DELETE FROM power_entry WHERE project_id=$1", project)
            await db.execute("ALTER TABLE power_entry ENABLE TRIGGER USER")
            await db.execute("DELETE FROM power_key WHERE project_id=$1", project)
            await db.execute("DELETE FROM platform_project WHERE project_id=$1", project)
            await db.execute("DELETE FROM team WHERE team_id=$1", team)
            await db.execute("DELETE FROM product_mini_member WHERE user_id=ANY($1)", people)
            await db.execute("DELETE FROM product_user_account WHERE user_id=ANY($1)", people)
            await db.close()
    asyncio.run(run())
