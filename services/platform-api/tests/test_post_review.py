"""后评估. All figures are invented. Set YHC_TEAMS_PG to a PostgreSQL with all migrations."""
import asyncio
from datetime import date, datetime, timedelta, timezone
import json
import os
from types import SimpleNamespace
from uuid import uuid4

from fastapi import FastAPI, Request
import httpx
import pytest

from yhcpower_platform.admin_staff import policy
from yhcpower_platform.identity_oem.account_routes import is_account_consumer_request
from yhcpower_platform.identity_oem.product_web_login import REVIEW
from yhcpower_platform.post_review import routes, rules
from yhcpower_platform.projects import routes as projects
from yhcpower_platform.settlement.rules import today

PG = os.environ.get("YHC_TEAMS_PG", "")
SETTING = {"nearBps": 500, "farBps": 1500, "minProjects": 3}
MWH = 1_000_000


def plan(per_month=100 * MWH, *, wind=0, own=80, ppm=(1_000_000, 980_000), revenue=6_000_000, correction="0.9", name="示例测算"):
    """100 MWh in every month, 80 % used on site, 2 % less in year 2."""
    return {"source": "CALCULATION", "calculation": {"projectId": str(uuid4()), "name": name, "savedAt": "2026-01-02T03:04:05Z", "method": "M", "contract": "1.5.0"}, "watts": 1_000_000,
            "months": [{"month": month, "pvWh": per_month - wind, "windWh": wind, "selfWh": per_month * own // 100} for month in range(1, 13)], "yearWh": 12 * per_month, "selfPpm": None,
            "years": [{"ppm": value, "revenueFen": revenue, "savedFen": None} for value in ppm],
            "factors": {"pvReferenceHours": "1100", "pvResourceHours": "1220", "pvCorrection": correction, "windCoefficient": None}}


def by_hand(**more):
    return {"source": "HAND", "calculation": None, "watts": None, "months": [], "yearWh": 1200 * MWH, "selfPpm": 700_000, "years": [{"ppm": 1_000_000, "revenueFen": None, "savedFen": None}], "factors": {}, **more}


def row(month, wh, **more):
    return {"month": month, "from": "HAND", "wh": wh, "selfWh": None, "missingMinutes": 0, "lack": None, "included": False, "fen": None, **more}


def test_the_first_month_counts_its_days_and_later_years_their_degradation():
    start, body = date(2025, 4, 16), plan()
    assert rules.months_from(start, date(2025, 4, 1)) == [] and rules.months_from(start, date(2025, 7, 1)) == [date(2025, 4, 1), date(2025, 5, 1), date(2025, 6, 1)]
    assert rules.months_from(date(2025, 11, 30), date(2026, 2, 1)) == [date(2025, 11, 1), date(2025, 12, 1), date(2026, 1, 1)]
    assert rules.month_forecast(body, start, date(2025, 4, 1), 1) == (50 * MWH, 40 * MWH)   # 15 of 30 days.
    assert rules.month_forecast(body, start, date(2025, 5, 1), 1) == (100 * MWH, 80 * MWH)
    assert rules.month_forecast(body, start, date(2026, 4, 1), 2) == rules.month_forecast(body, start, date(2040, 4, 1), 16) == (98 * MWH, 78_400_000)
    assert rules.share(1, 1, 2) == 1 and rules.share(1, 1, 3) == 0
    assert rules.month_forecast(by_hand(), start, date(2025, 5, 1), 1) is None


def test_the_words_follow_the_bands():
    assert [rules.verdict(real, 1000, SETTING) for real in (1000, 950, 1050, 949, 1051, 851, 850, 1149, 1150, 0)] == [
        "SAME", "SAME", "SAME", "LOW", "HIGH", "LOW", "MUCH_LOW", "HIGH", "MUCH_HIGH", "MUCH_LOW"]
    assert rules.verdict(5, None, SETTING) is None and rules.verdict(5, 0, SETTING) is None


def test_the_ledger_comes_before_the_bill_and_the_bill_before_what_was_typed():
    day = {"PV": 1000, "pvOut": 200, "A": 90, "B": 4, "C": 2}
    june, start = date(2026, 6, 1), date(2026, 1, 1)
    ledger = rules.of_ledger([day] * 30, start, june)
    assert ledger == {"from": "LEDGER", "wh": 30_000, "selfWh": 24_000, "missingMinutes": 0, "lack": None}
    assert rules.of_ledger([day] * 29, start, june)["missingMinutes"] == 1440 and rules.of_ledger([day] * 29, start, june)["lack"] == "HOURS"
    assert rules.of_ledger([day] * 15, date(2026, 6, 16), june)["lack"] is None   # Nothing is missing before the first day.
    lines = [{"wh": 700}, {"wh": 100}]
    bill = rules.of_bill({"lines": lines, "surplus": {"wh": 200}, "energy": {"from": "HAND"}})
    part = rules.of_bill({"lines": lines, "surplus": None, "energy": {"from": "HAND"}})
    assert (bill["wh"], bill["selfWh"], bill["lack"]) == (1000, 800, None) and (part["wh"], part["selfWh"], part["lack"]) == (800, None, "SURPLUS")
    assert rules.of_bill({"lines": lines, "surplus": {"wh": 1}, "energy": {"missingMinutes": 15}})["lack"] == "HOURS" and rules.of_bill({"lines": []}) is None
    typed = {"wh": 5, "selfWh": None}
    source = lambda *found, wind=False: (rules.real_month(*found, wind)["from"], rules.real_month(*found, wind)["lack"])
    assert source(ledger, bill, typed) == ("LEDGER", None) and source(None, bill, typed) == ("BILL", None) and source(None, None, typed) == ("HAND", None) and source(None, None, None) == (None, None)
    # A ledger with gaps stays the source; a bill without the electricity sold to the grid gives way to a typed total.
    assert source({**ledger, "lack": "HOURS"}, None, typed) == ("LEDGER", "HOURS") and source(None, part, typed) == ("HAND", None) and source(None, part, None) == ("BILL", "SURPLUS")
    assert source(ledger, None, None, wind=True) == ("LEDGER", "WIND") and source(ledger, None, typed, wind=True) == ("HAND", None)


def test_a_year_is_judged_when_all_its_months_count():
    start = date(2025, 1, 1)
    months = rules.months_from(start, date(2026, 3, 1))
    rows = [row(month, 90 * MWH, selfWh=81 * MWH, fen=400_000) for month in months]
    rows[3].update(lack="HOURS", wh=1)
    found = rules.compare(plan(), start, rows, SETTING)
    first, second = found["years"]
    assert (first["counted"], first["full"], first["verdict"], first["ratio"], first["forecastWh"]) == (11, False, None, 900_000, 1100 * MWH)
    assert found["months"][3]["ratio"] is None and found["months"][3]["verdict"] is None and found["months"][0]["verdict"] == "LOW" and found["months"][0]["hours"] == 90_000
    assert (first["self"], first["forecastSelf"]) == (900_000, 800_000) and (first["fen"], first["forecastFen"], first["moneyVerdict"]) == (4_800_000, 6_000_000, "MUCH_LOW")
    assert (second["counted"], second["forecastWh"], second["forecastFen"]) == (2, 196 * MWH, None) and second["from"] == date(2026, 1, 1)
    rows[3]["included"] = True   # Taken in knowingly.
    first = rules.compare(plan(), start, rows, SETTING)["years"][0]
    assert first["full"] and first["verdict"] == "MUCH_LOW" and first["forecastHours"] == 1_200_000
    # The first year from the middle of a month: the money of the days before is not expected.
    late = [row(month, 100 * MWH, fen=1) for month in rules.months_from(date(2025, 4, 16), date(2026, 4, 1))]
    assert rules.compare(plan(), date(2025, 4, 16), late, SETTING)["years"][0]["forecastFen"] == 5_750_000


def test_a_typed_yearly_figure_is_only_compared_with_a_whole_year():
    start = date(2025, 1, 1)
    rows = [row(month, 100 * MWH, selfWh=60 * MWH) for month in rules.months_from(start, date(2026, 1, 1))]
    year = rules.compare(by_hand(), start, rows, SETTING)["years"][0]
    assert (year["forecastWh"], year["verdict"], year["self"], year["forecastSelf"]) == (1200 * MWH, "SAME", 600_000, 700_000)
    half = rules.compare(by_hand(), start, rows[:6], SETTING)["years"][0]
    assert half["wh"] == 600 * MWH and half["forecastWh"] is half["ratio"] is half["verdict"] is None
    late = [row(month, 1) for month in rules.months_from(date(2025, 1, 11), date(2026, 1, 1))]
    assert rules.compare(by_hand(yearWh=365 * MWH), date(2025, 1, 11), late, SETTING)["years"][0]["forecastWh"] == 355 * MWH
    assert rules.compare(None, start, rows, SETTING)["years"][0]["wh"] == 1200 * MWH


def test_only_solar_or_wind_alone_with_our_factor_goes_into_the_summary():
    start = date(2025, 1, 1)
    rows = [row(month, 90 * MWH) for month in rules.months_from(start, date(2026, 1, 1))]
    of = lambda body: rules.result(body, rules.compare(body, start, rows, SETTING)["months"])
    assert of(plan()) == {"kind": "PV", "months": 12, "realWh": 1080 * MWH, "forecastWh": 1200 * MWH, "factor": "0.9"}
    assert of(plan(wind=MWH)) is None and of(plan(correction=None)) is None and of(by_hand()) is None and of(None) is None
    wind = plan(wind=100 * MWH)
    wind["factors"]["windCoefficient"] = "0.16"
    assert of(wind)["kind"] == "WIND" and of(wind)["factor"] == "0.16"


def test_the_apps_reach_the_review_and_nothing_else():
    base = f"/api/v2/account/projects/{uuid4()}/review"
    asks = lambda method, path: is_account_consumer_request(SimpleNamespace(method=method, url=SimpleNamespace(path=path)))
    for method, tail in (("GET", ""), ("PUT", ""), ("POST", "/forecasts"), ("PUT", "/months/2026-11"), ("PUT", "/years/2")):
        assert asks(method, base + tail) and REVIEW.fullmatch(f"{method} {base + tail}"), (method, tail)
    for method, tail in (("DELETE", ""), ("POST", ""), ("GET", "/forecasts"), ("PUT", "/months/x"), ("GET", "s"), ("PUT", "/years/200"), ("DELETE", f"/forecasts/{uuid4()}")):
        assert not asks(method, base + tail) and not REVIEW.fullmatch(f"{method} {base + tail}"), (method, tail)
    assert not asks("GET", "/api/v2/admin/post-review")


class Accounts:
    async def authenticate(self, request):
        value = request.headers.get("authorization")
        return {"userId": value} if value else None


def back(count):
    now = today()
    return rules.following(now.replace(day=1), -count)


@pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")
def test_postgres_versions_months_and_who_may(monkeypatch):
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    owner, chief, helper, stranger = people = [uuid4() for _ in range(4)]

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        for number, person in enumerate(people):
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,$3,'x','ACTIVE')", person, f"r{person.hex[:20]}", f"后评估测试{number}")
        team = await db.fetchval("INSERT INTO team(name,owner_user_id) VALUES('后评估测试队',$1) RETURNING team_id", chief)
        await db.execute("INSERT INTO team_member(user_id,team_id,role) VALUES($1,$4,'OWNER'),($2,$4,'MEMBER'),($3,$4,'MEMBER')", chief, owner, helper, team)
        project = await db.fetchval("INSERT INTO platform_project(project_code,name,kind,owner_user_id,team_id,region_code,pv_kw) VALUES($1,'六号厂房','CI',$2,$3,'440104',1000) RETURNING project_id",
                                    f"YP{uuid4().int % 10 ** 8:08d}", owner, team)
        await db.execute("INSERT INTO project_stage(project_id,stage) VALUES($1,'ASSET')", project)
        app = FastAPI()
        app.include_router(routes.create_post_review_router(runtime, Accounts()))
        base = f"{projects.PATH}/{project}/review"
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
                async def ask(person, method="GET", tail="", body=None):
                    answer = await web.request(method, base + tail, json=body, headers={"Authorization": str(person)} if person else {})
                    return answer.json() if answer.status_code == 200 else answer.json()["detail"]
                empty = await ask(helper)
                assert (empty["forecasts"], empty["startDay"], empty["canChange"], empty["running"], empty["projectWatts"]) == ([], None, False, False, 1_000_000)
                assert await ask(helper, "POST", "/forecasts", plan()) == "BUILD_REVIEW_NOT_ALLOWED" and await ask(stranger) == await ask(stranger, "POST", "/forecasts", plan()) == "PROJECT_UNKNOWN"
                assert await ask(None) == "ACCOUNT_SIGN_IN_REQUIRED"
                # Versions: the same one sent twice stays one, a new one leaves the old one as it is.
                one = await ask(owner, "POST", "/forecasts", plan())
                assert one["running"] and await db.fetchval("SELECT late FROM project_stage WHERE project_id=$1 AND stage='RUN'", project)
                same = await ask(owner, "POST", "/forecasts", {**plan(), "calculation": {**plan()["calculation"], "projectId": (await stored(db, project))["calculation"]["projectId"]}})
                assert [row["version"] for row in same["forecasts"]] == [1] and "projectId" not in str(same)
                two = await ask(chief, "POST", "/forecasts", plan(110 * MWH))
                assert [row["version"] for row in two["forecasts"]] == [2, 1] and two["forecastId"] == two["forecasts"][0]["id"] and two["forecasts"][1] == one["forecasts"][0]
                assert (await ask(owner, "PUT", "", {"forecastId": one["forecastId"]}))["forecastId"] == one["forecastId"]
                assert await ask(owner, "PUT", "", {"forecastId": str(uuid4())}) == "BUILD_REVIEW_UNKNOWN" and await ask(owner, "PUT", "", {"startDay": (today() + timedelta(days=1)).isoformat()}) == "BUILD_REVIEW_START"
                for wrong in ({**plan(), "yearWh": 1}, {**plan(), "months": plan()["months"][:11]}, {**plan(), "calculation": None}, by_hand(months=plan()["months"]), by_hand(factors={"pvCorrection": "0.9"}), by_hand(years=[{"ppm": 5}])):
                    assert isinstance(await ask(owner, "POST", "/forecasts", wrong), list)
                start = back(4)
                begun = await ask(owner, "PUT", "", {"startDay": start.isoformat()})
                assert len(begun["months"]) == 4 and begun["years"][0]["counted"] == 0 and begun["forecastId"] == one["forecastId"]
                # Month 1 typed, month 2 a bill, month 3 the ledger, month 4 the ledger with a gap.
                path = lambda month: f"/months/{month.isoformat()[:7]}"
                typed = {"generationKwh": "90000", "selfKwh": "72000.5", "receivedFen": 500000, "included": False}
                for month in (back(4), back(3), back(2), back(1)):
                    await ask(owner, "PUT", path(month), typed)
                assert await ask(owner, "PUT", path(back(0)), typed) == "BUILD_REVIEW_MONTH_OPEN" and await ask(helper, "PUT", path(back(2)), typed) == "BUILD_REVIEW_NOT_ALLOWED"
                assert isinstance(await ask(owner, "PUT", path(back(2)), {**typed, "selfKwh": "90001"}), list)
                bill = await db.fetchval("INSERT INTO sale_bill(project_id,month,body,total_fen,state,issued_on,due_on) VALUES($1,$2,$3,100,'ISSUED',$2,$2) RETURNING bill_id", project, back(3),
                                         json.dumps({"lines": [{"wh": 60 * MWH}], "surplus": {"wh": 40 * MWH}, "energy": {"from": "HAND"}}))
                await db.execute("INSERT INTO sale_receipt(bill_id,amount_fen,day) VALUES($1,4200,$2)", bill, back(2))
                await ledger_days(db, project, back(2), 0)
                await ledger_days(db, project, back(1), 2)
                found = await ask(helper)
                assert [row["from"] for row in found["months"]] == ["HAND", "BILL", "LEDGER", "LEDGER"] and [row["lack"] for row in found["months"]] == [None, None, None, "HOURS"]
                assert [row["counts"] for row in found["months"]] == [True, True, True, False] and found["months"][3]["missingMinutes"] == 2880 and found["months"][3]["ratio"] is None
                assert found["months"][1]["wh"] == 100 * MWH and (found["months"][1]["fen"], found["months"][1]["fenFrom"]) == (500000, "HAND") and found["months"][0]["selfWh"] == 72_000_500
                await ask(owner, "PUT", path(back(3)), {**typed, "receivedFen": None})
                assert ((await ask(owner))["months"][1]["fen"], (await ask(owner))["months"][1]["fenFrom"]) == (4200, "BILL")
                taken = await ask(owner, "PUT", path(back(1)), {"included": True})
                assert taken["months"][3]["counts"] and taken["years"][0]["counted"] == 4 and taken["years"][0]["verdict"] is None
                said = await ask(chief, "PUT", "/years/1", {"causes": ["DIRT", "CURTAILED", "DIRT"], "note": "示例说明"})
                assert (said["years"][0]["causes"], said["years"][0]["note"]) == (["CURTAILED", "DIRT"], "示例说明") and isinstance(await ask(chief, "PUT", "/years/1", {"causes": ["BLAME"]}), list)
                kept = await db.fetchrow("SELECT * FROM post_review_result WHERE project_id=$1", project)
                assert (kept["kind"], kept["months"], str(kept["factor"])) == ("PV", 4, "0.90000000")
                await ask(owner, "POST", "/forecasts", by_hand())   # Not calculated with our resource data any more.
                assert await db.fetchval("SELECT count(*) FROM post_review_result WHERE project_id=$1", project) == 0
                await db.execute("UPDATE platform_project SET retired_on=current_date WHERE project_id=$1", project)
                assert await ask(owner, "PUT", "", {"startDay": start.isoformat()}) == "PROJECT_RETIRED" and not (await ask(owner))["canChange"]
                async with asyncpg.create_pool(runtime, min_size=1, max_size=1) as pool:   # What was saved stays.
                    for statement in ("UPDATE post_review_forecast SET version=9", "DELETE FROM post_review_forecast", "UPDATE post_review_month SET received_fen=1", "DELETE FROM post_review_month"):
                        with pytest.raises(asyncpg.InsufficientPrivilegeError):
                            await pool.execute(statement)
        finally:
            await db.execute("DELETE FROM power_day WHERE project_id=$1", project)
            for table in ("power_reading", "power_entry"):
                await db.execute(f"ALTER TABLE {table} DISABLE TRIGGER USER")
                await db.execute(f"DELETE FROM {table} WHERE project_id=$1", project)
                await db.execute(f"ALTER TABLE {table} ENABLE TRIGGER USER")
            await db.execute("DELETE FROM power_key WHERE project_id=$1", project)
            await db.execute("DELETE FROM platform_project WHERE project_id=$1", project)
            await db.execute("DELETE FROM team WHERE team_id=$1", team)
            await db.execute("DELETE FROM product_user_account WHERE user_id=ANY($1)", people)
            await db.close()
    asyncio.run(run())


async def stored(db, project):
    return json.loads(await db.fetchval("SELECT body FROM post_review_forecast WHERE project_id=$1 ORDER BY version LIMIT 1", project))


async def ledger_days(db, project, month, gap):
    """One record for the meter, and the sums of the days without the last `gap` ones. The first revision of a day is wrong."""
    key, at = uuid4().hex[:16], datetime(month.year, month.month, 1, 12, tzinfo=timezone(timedelta(hours=8)))
    if not await db.fetchval("SELECT 1 FROM power_key WHERE project_id=$1", project):
        await db.execute("INSERT INTO power_key(key_id,project_id,algorithm,public_key) VALUES($1,$2,'Ed25519',$3)", key, project, "a" * 64)
        await db.execute("INSERT INTO power_entry(project_id,seq,day,start_at,end_at,body,fingerprint,key_id,signature) VALUES($1,1,$2,$3,$4,'{}',$5,$6,$7)", project, month, at, at + timedelta(minutes=15), uuid4().hex * 2, key, "b" * 128)
        await db.execute("INSERT INTO power_reading(project_id,seq,role,start_wh,end_wh) VALUES($1,1,'PV',0,1)", project)
    sums = {"PV": 3 * MWH, "IN": 0, "OUT": MWH, "pvOut": MWH, "load": 2 * MWH, "greenLoad": 2 * MWH, "A": 96, "B": 0, "C": 0}
    for day in range((rules.following(month, 1) - month).days - gap):
        for revision, pv in ((1, 9), (2, 3 * MWH)):
            await db.execute("INSERT INTO power_day(project_id,day,revision,records,last_seq,root,sums) VALUES($1,$2,$3,96,1,$4,$5)", project, month + timedelta(days=day), revision, "c" * 64, json.dumps({**sums, "PV": pv}))


@pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")
def test_postgres_the_summary_names_nobody_and_hides_few_projects(monkeypatch):
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        made = []

        async def add(region, real, *, kind="PV", months=12, sample=False, factor="0.9"):
            project = await db.fetchval("INSERT INTO platform_project(project_code,name,kind,region_code,sample) VALUES($1,'秘密项目','CI',$2,$3) RETURNING project_id", f"{'SL' if sample else 'YP'}{uuid4().int % 10 ** 8:08d}", region, sample)
            made.append(project)
            await db.execute("INSERT INTO post_review_result(project_id,kind,months,real_wh,forecast_wh,factor) VALUES($1,$2,$3,$4,1000,$5::text::numeric)", project, kind, months, real, factor)
        app = FastAPI()

        @app.middleware("http")
        async def staff(request: Request, call_next):
            request.state.admin_person = policy.Person("staff", "示例人员", True)
            return await call_next(request)
        app.include_router(routes.create_post_review_admin_router(runtime))
        try:
            for region, real in (("990101", 800), ("990101002", 900), ("990102", 1000), ("990201", 1500), ("980101", 700), ("980101", 700), *(("970101", real) for real in (800, 900, 1000, 1100, 1200))):
                await add(region, real)
            await add("990101", 1, sample=True)
            await add("990101", 1, months=11)
            await add("990101", 700, kind="WIND")
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
                read = lambda **query: web.get(routes.ADMIN, params=query)
                answer = (await read()).json()
                ours = [row for row in answer["rows"] if row["region"][:2] in ("97", "98", "99")]
                # Fewer than five projects: the median alone, so that no single project can be worked out.
                assert ours == [{"region": "970000", "projects": 5, "low": 900_000, "ratio": 1_000_000, "high": 1_100_000, "factor": 900_000, "suggested": 900_000},
                                {"region": "990000", "projects": 4, "ratio": 950_000}] and answer["tooFew"] >= 1
                assert "秘密" not in str(answer) and not any(str(project) in str(answer) for project in made)
                city = (await read(region="990000")).json()
                assert city["rows"] == [{"region": "990100", "projects": 3, "ratio": 900_000}] and city["tooFew"] == 1
                district = (await read(region="990100")).json()
                assert district["rows"] == [] and district["tooFew"] == 2
                straight = (await read(region="990000", counties="true")).json()   # 北京 and others have no cities.
                assert straight["rows"] == [] and straight["tooFew"] == 3
                assert (await read(region="990000", kind="WIND")).json()["rows"] == [] and (await read(region="99")).status_code == 422
                body = {"nearBps": 300, "farBps": 1000, "minProjects": 2}
                assert (await web.put(routes.ADMIN + "/setting", json=body)).json() == {"setting": body}
                assert [row["region"] for row in (await read(region="990100")).json()["rows"]] == ["990101"]
                for wrong in ({**body, "minProjects": 1}, {**body, "farBps": 300}):
                    assert (await web.put(routes.ADMIN + "/setting", json=wrong)).status_code == 422
        finally:
            await db.execute("UPDATE post_review_setting SET near_bps=500,far_bps=1500,min_projects=3")
            await db.execute("DELETE FROM platform_project WHERE project_id=ANY($1)", made)
            await db.close()
    asyncio.run(run())


def test_who_maintains_the_data_reads_the_summary_and_only_the_owner_sets_the_limits():
    person = lambda *roles, owner=False: policy.Person("a", "示例", owner, roles)
    assert policy.refusal(person("DATA"), "GET", routes.ADMIN) is None and policy.refusal(person("OPERATIONS"), "PUT", routes.ADMIN + "/setting")
    assert policy.refusal(person("DATA"), "PUT", routes.ADMIN + "/setting") and policy.refusal(person(owner=True), "PUT", routes.ADMIN + "/setting") is None
