"""电力地图: what may be entered, how uploads are compared, how the map is cut, and who gets which part."""
import asyncio
import gzip
from io import BytesIO
import json
import os
from pathlib import Path
from uuid import UUID, uuid4

import httpx
from openpyxl import load_workbook
from pydantic import ValidationError
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse

from yhcpower_platform.account_access.models import AccountAccessRule, default_rule
from yhcpower_platform.admin_staff.policy import Person, change, refusal
from yhcpower_platform.admin_staff.routes import admit
from yhcpower_platform.energy_map import cut, intake, models, private, regions, routes
from yhcpower_platform.energy_map.repository import EnergyMapRepository, columns, compare
from yhcpower_platform.energy_map.routes import ADMIN, PATH, create_energy_map_admin_router, create_energy_map_router, open_files
from yhcpower_platform.identity_oem.account_routes import is_account_consumer_request
from yhcpower_platform.identity_oem.account_service import AccountError
from yhcpower_platform.identity_oem.product_web_login import ENERGY_MAP

SETTINGS = {"exampleProvince": "370000", "backboneKv": 500, "levels": {"VISITOR": "TOTALS", "REGISTERED": "BACKBONE", "OEM": "FULL", "TEAM_OEM": "FULL"}}
STATION = {"content": "STATION", "kind": "STATION", "name": "测试站", "region": "370100", "x": 117120, "y": 36650, "voltageKv": 220, "source": "试验", "licence": "PUBLIC"}
LINE = {"content": "LINE", "kind": "LINE", "region": "370000", "alsoIn": ["320000"], "shape": [117000, 36000, 117500, 36004, 118000, 36000, 118000, 34500], "voltageKv": 500,
        "source": "试验", "licence": "OPEN_LINES"}


def item(**more):
    return models.Item(**{**STATION, **more})


def test_regions_are_those_of_the_map_itself():
    own = Path(regions.__file__).with_name("regions.json")
    assert own.read_bytes() == (Path(__file__).resolve().parents[3] / "packages/ui-components/src/map/regions.json").read_bytes()
    assert regions.locate("山东", "济南", "历下区") == "370102" and regions.full_name("370102") == "山东省济南市历下区"
    assert regions.locate("北京市", "北京市", "海淀区") == regions.locate("北京", "", "海淀") == "110108"
    assert regions.path("110108") == ("110000", "", "110108") and regions.path("370102") == ("370000", "370100", "370102")
    # A city that stands directly below its province.
    assert regions.path(regions.locate("河南", "济源市"))[0] == "410000"
    for wrong in (("", ""), ("山东", "苏州"), ("某省", "")):
        with pytest.raises(ValueError):
            regions.locate(*wrong)


def test_the_map_takes_nothing_that_it_may_not_show():
    assert models.Company(fullName="某核电工程有限公司", category="BUILDING", region="110000", source="官网").creditCode == ""
    for wrong in ({"name": "某核电站"}, {"remark": "军用"}, {"kind": "NUCLEAR", "content": "PLANT"}, {"x": 117.12}, {"x": 104000, "y": 30000}, {"powerKw": 100000.0},
                  {"voltageKv": None}, {"shape": [1, 2, 3, 4]}, {"region": "999999"}, {"licence": "PRIVATE"}, {"owner": "x"}):
        with pytest.raises(ValidationError):
            item(**wrong)
    with pytest.raises(ValidationError, match="容量不能放在地图上"):
        item(content="PLANT", kind="COAL", voltageKv=None, powerKw=1.0)
    storage = models.Item(content="STORAGE", kind="CI_STORAGE", region="370102", powerKw=1000, energyKwh=2000, source="备案", licence="USER")
    # Without a position it stands in the middle of its city and says so.
    assert (storage.x, storage.y, storage.exact) == (117210, 36640, False)


def test_sheets_and_packages():
    name, raw = intake.template("points")
    book = load_workbook(BytesIO(raw))
    assert name.endswith(".xlsx") and book.sheetnames == ["电站、变电站、储能和负荷", "填写说明"]
    sheet = book.worksheets[0]
    heads = [str(cell.value).rstrip("*") for cell in sheet[1]]

    def line(**values):
        sheet.append([values.get(head) for head in heads])
    line(类型="集中式储能", 名称="济南储能", 省="山东", 市="济南", 经度=117.12, 纬度=36.65, **{"坐标来自": "高德", "功率（kW）": 100000, "容量（kWh）": 200000, "资料来源": "省能源局"})
    line(类型="核电", 省="山东", 资料来源="x")
    line(类型="风电", 名称="某风电场", 省="山东", 市="苏州", 资料来源="x")
    line(类型="变电站", 名称="少电压", 省="山东", 资料来源="x")
    out = BytesIO()
    book.save(out)
    rows = intake.read(out.getvalue())
    storage = rows[0]["item"]
    # 高德 lies about 500 m beside the true place here.
    assert storage.kind == "GRID_STORAGE" and (storage.x, storage.y) != (117120, 36650) and abs(storage.x - 117120) < 10
    assert [("item" in row, row["line"]) for row in rows] == [(True, 2), (False, 3), (False, 4), (False, 5)]
    assert "没有“核电”这个类型" in rows[1]["problem"] and "没有找到城市“苏州”" in rows[2]["problem"] and rows[3]["problem"] == "没有填写电压等级"

    _, raw = intake.template("figures")
    book = load_workbook(BytesIO(raw))
    heads = [str(cell.value).rstrip("*") for cell in book.worksheets[0][1]]
    book.worksheets[0].append([{"省": "山东", "市": "济南", "常住人口（人）": 9437000, "户用光伏户数（户）": 5, "资料日期": "2025-12-31", "资料来源": "统计公报"}.get(head) for head in heads])
    out = BytesIO()
    book.save(out)
    assert [(row["figure"].figure, row["figure"].region, row["figure"].value) for row in intake.read(out.getvalue())] == [("PV_HOME_COUNT", "370100", 5), ("POPULATION", "370100", 9437000)]

    package = {"format": intake.PACKAGE, "source": "公开数据", "licence": "PUBLIC", "records": [
        {key: value for key, value in STATION.items() if key not in ("source", "licence")} | {"key": "s1"}, {**STATION, "name": "核电站"}, "x"]}
    rows = intake.read(gzip.compress(json.dumps(package).encode()))
    assert rows[0]["key"] == "s1" and rows[0]["item"].source == "公开数据" and [row.get("problem") for row in rows[1:]] == ["地图上不能放核电和军事设施", "这一条的格式不对"]
    for wrong in (b"", b"hello", b"[]", b"PK\x03\x04", gzip.compress(b"{}"), b"\x1f\x8b\x08", json.dumps({**package, "records": []}).encode()):
        with pytest.raises(models.EnergyMapError):
            intake.read(wrong)


def known(number, given, **more):
    return {**columns(given), "item_no": number, "source_key": None, "edited": False, **more}


def test_an_upload_is_compared_with_what_is_there():
    first, second = known(1, item(), source_key="s1"), known(2, item(name="改过", x=117300), source_key="s2", edited=True)
    rows = [{"line": 1, "item": item(), "key": "s1"}, {"line": 2, "item": item(name="新名字"), "key": "s1x"}, {"line": 3, "item": item(name="原名", x=117300), "key": "s2"},
            {"line": 4, "item": item(name="另一来源", x=117122, source="别处"), "key": "z9"}, {"line": 5, "item": item(name="远处", x=117900), "key": None},
            {"line": 6, "item": item(name="远处", x=117900), "key": None}, {"line": 7, "problem": "错了", "shown": {"name": "x"}},
            {"line": 8, "item": item(voltageKv=110), "key": None}]
    found = {row[0]: row[1:] for row in compare(rows, [first, second], {})}
    assert [found[line][0] for line in range(1, 9)] == ["SAME", "NEW", "KEPT", "NEAR", "NEW", "PROBLEM", "PROBLEM", "CHANGED"]
    assert "测试站" in found[4][1] and found[8][3] == 1
    changed = compare([{"line": 1, "item": item(name="改名"), "key": "s1"}], [first], {})[0]
    assert changed[1] == "CHANGED" and changed[4] == 1


def test_files_hold_only_what_their_name_says():
    rows = [known(1, item(name="小站")), known(2, item(name="大站", voltageKv=500)), known(3, models.Item(**LINE)),
            known(4, models.Item(content="PLANT", kind="WIND", name="风电场", region="370102", x=117100, y=36600, source="s", licence="PUBLIC"))]
    from datetime import date
    figures = [{"region": code, "figure": "POPULATION", "value": 5, "as_of": date(2025, 12, 31), "source": "统计公报"} for code in ("370000", "370100")]
    files = cut.cut(rows, figures, SETTINGS)
    assert set(files) == {"totals", "backbone", "lines-370000", "places-370000", "lines-320000", "places-320000"}
    assert "大站" not in json.dumps(files["backbone"], ensure_ascii=False) and files["backbone"]["stations"] == [[117120, 36650, 500]]
    # The corner of four thousandths is gone in the national picture and still there in the provinces.
    assert files["backbone"]["lines"] == [[500, 117000, 36000, 1000, 0, 0, -1500]]
    assert files["lines-370000"] == files["lines-320000"] == {"lines": [[3, 500, 117000, 36000, 500, 4, 500, -4, 0, -1500]]}
    assert files["places-320000"] == {"places": [], "figures": {}}
    assert files["places-370000"]["places"][2] == [4, 117100, 36600, "WIND", 0, "风电场", "370102", 1]
    totals = files["totals"]["provinces"]["370000"]
    assert totals["stations"] == {"220": 1, "500": 1} and totals["kinds"] == {"WIND": 1} and totals["figures"] == {"POPULATION": [5.0, "2025-12-31", "统计公报"]}
    assert files["places-370000"]["figures"] == {"370100": {"POPULATION": [5.0, "2025-12-31", "统计公报"]}}
    assert cut.pack(files["backbone"]) == cut.pack(json.loads(json.dumps(files["backbone"])))


def test_who_sees_how_much():
    files = dict.fromkeys(("totals", "backbone", "lines-370000", "places-370000", "lines-320000", "places-320000"))
    assert open_files(SETTINGS, files, ["VISITOR"]) == ("TOTALS", ["totals"])
    assert open_files(SETTINGS, files, ["REGISTERED"]) == ("BACKBONE", ["totals", "backbone", "lines-370000", "places-370000"])
    assert open_files(SETTINGS, files, ["REGISTERED", "OEM"]) == ("FULL", list(files))
    with pytest.raises(ValidationError):
        models.MapSettings(**{**SETTINGS, "levels": {**SETTINGS["levels"], "VISITOR": "FULL"}})
    rule = AccountAccessRule.model_validate(default_rule())
    assert (rule.modules["energy-map"].desktop, rule.modules["energy-map"].web) == ("hidden", "hidden")


def test_staff_enter_and_the_owner_publishes():
    staff = Person("1", "小李", roles=("DATA",))
    for method, path in (("GET", ""), ("GET", "/items"), ("POST", "/items"), ("PUT", "/items/3"), ("DELETE", "/items/3"), ("PUT", "/figures"), ("POST", "/batches"),
                         ("POST", f"/batches/{uuid4()}/apply"), ("DELETE", f"/batches/{uuid4()}")):
        assert refusal(staff, method, ADMIN + path) is None, (method, path)
    for method, path in (("POST", "/publish"), ("PUT", "/settings")):
        assert refusal(staff, method, ADMIN + path) == "ADMIN_OWNER_REQUIRED"
    for method, path in (("GET", "/private"), ("GET", "/private/SECTION/370000"), ("POST", "/private/import"), ("PUT", f"/private/grants/{uuid4()}")):
        assert refusal(staff, method, ADMIN + path) == "ADMIN_OWNER_REQUIRED" and refusal(Person("3", "x", owner=True), method, ADMIN + path) is None
    assert refusal(Person("2", "x", roles=("CONTENT",)), "PUT", ADMIN + "/items/3") == "ADMIN_ROLE_REQUIRED"
    assert change("POST", ADMIN + "/publish")[:2] == ("电力地图", "发布")
    request = lambda method, path: type("R", (), {"method": method, "url": type("U", (), {"path": path})})
    for path in (PATH, PATH + "/files/totals", PATH + "/files/lines-370000", PATH + "/items/12", PATH + "/private/370000"):
        assert is_account_consumer_request(request("GET", path)) and ENERGY_MAP.fullmatch(path) and not is_account_consumer_request(request("POST", path))
    assert not ENERGY_MAP.fullmatch(PATH + "/files/../x")


def test_nuclear_power_is_only_a_total_and_counties_can_be_switched_off():
    from datetime import date
    figures = [{"region": code, "figure": "NUCLEAR_KW", "value": 5, "as_of": date(2025, 12, 31), "source": "国家能源局"} for code in ("330000", "330424")]
    files = cut.cut([], figures, SETTINGS)
    assert files["places-330000"]["figures"]["330424"]["NUCLEAR_KW"][0] == 5 and files["places-330000"]["places"] == []
    files = cut.cut([], figures, {**SETTINGS, "localNuclear": False})
    assert "330424" not in str(files) and files["totals"]["provinces"]["330000"]["figures"]["NUCLEAR_KW"][0] == 5
    assert models.MapSettings.model_validate(SETTINGS).localNuclear


PRIVATE = {"topic": "NODE_PRICE", "key": "s1", "region": "370100", "station": "s1", "title": "示例变", "rows": [["平均电价", "300 元/MWh"]], "hours": [1.0] * 24, "source": "交易中心", "asOf": "2026-08"}


def private_file(*records):
    return json.dumps({"format": "yhc-energy-map-private/1", "records": records}).encode()


def test_private_file_is_taken_as_a_whole_or_not_at_all():
    assert private.read(private_file(PRIVATE))[0].title == "示例变"
    for wrong in ({**PRIVATE, "region": "999999"}, {**PRIVATE, "title": "某核电站"}, {**PRIVATE, "x": 1}, {**PRIVATE, "hours": [1.0]}):
        with pytest.raises(models.EnergyMapError):
            private.read(private_file({**PRIVATE, "key": "s2"}, wrong))
    with pytest.raises(models.EnergyMapError):
        private.read(private_file(PRIVATE, PRIVATE))


@pytest.mark.skipif(not os.environ.get("YHC_ENERGY_MAP_PG"), reason="owned PostgreSQL with all migrations, opt-in")
def test_private_data_only_reaches_accounts_with_a_grant():
    url, boss, users = os.environ["YHC_ENERGY_MAP_PG"], Person(str(uuid4()), "负责人", owner=True), [uuid4(), uuid4()]

    class Access:
        async def level(self, owner, module, client):
            return "USE", None

        async def tiers(self, owner):
            return ["VISITOR"] if owner is None else ["REGISTERED", "OEM", "TEAM_OEM"], None

    class Accounts:
        pass

    async def run():
        import asyncpg
        db = await asyncpg.connect(url)
        await db.execute("TRUNCATE energy_map_private,energy_map_grant")
        for user in users:
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,status,activation_hash,activation_expires_at) VALUES($1,$2,$2,'PENDING_ACTIVATION',$3,now())",
                             user, f"private{user.hex[:12]}", user.hex * 2)
        base = EnergyMapRepository(url.replace("yhcpower_app@", "yhcpower_runtime@", 1))
        store = private.PrivateRepository(base)
        await store.put(private.read(private_file(PRIVATE, {**PRIVATE, "topic": "SECTION", "key": "a", "station": None})), boss)
        assert await store.topics(None) == [] == await store.topics(users[0])
        await store.give(users[0], private.Grant(topics=["NODE_PRICE"]), boss)
        assert await store.topics(users[0]) == ["NODE_PRICE"] and await store.topics(users[1]) == []
        found = await store.look(users[0], await store.topics(users[0]), "370000")
        assert [row["topic"] for row in found] == ["NODE_PRICE"] and found[0]["hours"][0] == 1 and await store.look(users[0], ["NODE_PRICE"], "330000") == []
        assert (await store.overview())["grants"][0]["looks"] == 2
        await db.execute("UPDATE energy_map_grant SET until=current_date-2")
        assert await store.topics(users[0]) == [] and (await store.overview())["grants"][0]["ended"]
        await store.give(users[0], private.Grant(topics=["NODE_PRICE", "SECTION"]), boss)
        who = {"now": None}
        original = routes.signed_in
        routes.signed_in = lambda accounts, web=None: (lambda request: asyncio.sleep(0, who["now"]))
        try:
            app = FastAPI()
            app.include_router(create_energy_map_router(base, Access(), Accounts()))
        finally:
            routes.signed_in = original
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
            for user, status in ((None, 404), (users[1], 404), (users[0], 200)):
                who["now"] = user
                answer = await web.get(PATH + "/private/370000?client=web")
                assert answer.status_code == status
                assert ("private" in (await web.get(PATH + "?client=web")).json()) is (status == 200 and bool(await base.published()))
            assert answer.headers["cache-control"] == "private, no-store" and len(answer.json()["items"]) == 2
        with pytest.raises(models.EnergyMapError) as missing:
            await store.give(uuid4(), private.Grant(topics=["SECTION"]), boss)
        assert missing.value.status == 404
        assert (await store.clear("SECTION"))["topics"][1]["count"] == 0
        assert (await store.take(users[0]))["grants"] == []
        await db.execute("DELETE FROM product_user_account WHERE user_id=ANY($1::uuid[])", users)
        await db.close()
    asyncio.run(run())


@pytest.mark.skipif(not os.environ.get("YHC_ENERGY_MAP_PG"), reason="owned PostgreSQL with all migrations, opt-in")
def test_postgres_whole_way():
    """From the upload over the comparison and the publication to what each kind of user gets, with the rights of the running program."""
    url = os.environ["YHC_ENERGY_MAP_PG"]
    boss, buyer, plain = (Person(str(uuid4()), name, owner=name == "负责人") for name in ("负责人", "oem", "user"))

    class Accounts:
        async def authenticate(self, request):
            name = request.headers["authorization"].removeprefix("Bearer ")
            if name not in ("oem", "user"):
                raise AccountError("ACCOUNT_SESSION_REQUIRED", 401)
            return {"userId": {"oem": buyer, "user": plain}[name].user_id}

    class Access:
        opened = "USE"

        async def level(self, owner, module, client):
            return self.opened, None

        async def tiers(self, owner):
            return (["VISITOR"] if owner is None else ["REGISTERED", "OEM"] if owner == UUID(buyer.user_id) else ["REGISTERED"]), None

    async def run():
        import asyncpg
        db = await asyncpg.connect(url)
        await db.execute("TRUNCATE energy_map_item,energy_map_history,energy_map_figure,energy_map_batch,energy_map_file,energy_map_publication,energy_map_use,energy_map_company CASCADE")
        await db.execute("DELETE FROM industry_company WHERE full_name LIKE '地图试验%'")
        for person in (buyer, plain):
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,status,activation_hash,activation_expires_at) VALUES($1::uuid,$2,$2,'PENDING_ACTIVATION',$3,now())",
                             person.user_id, person.name + person.user_id[:8], person.user_id.replace("-", "") * 2)
        store, access = EnergyMapRepository(url.replace("yhcpower_app@", "yhcpower_runtime@", 1)), Access()
        app = FastAPI()

        @app.middleware("http")
        async def admitted(request, call_next):
            if "/admin/" in request.url.path:
                try:
                    admit(request, boss)
                except HTTPException as error:
                    return JSONResponse(status_code=error.status_code, content={"detail": error.detail})
            return await call_next(request)
        app.include_router(create_energy_map_admin_router(store))
        user_routes = create_energy_map_router(store, access, Accounts())
        app.include_router(user_routes)
        client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")

        async def ask(method, path, status=200, who=None, **more):
            answer = await client.request(method, path, headers={"authorization": f"Bearer {who}"} if who else {}, **more)
            assert answer.status_code == status, (path, answer.status_code, answer.text[:300])
            return answer.json() if answer.content else None
        package = {"format": intake.PACKAGE, "source": "公开数据", "licence": "PUBLIC", "records": [
            {**STATION, "key": "s1"}, {**STATION, "key": "s2", "name": "大站", "voltageKv": 500, "x": 117900}, {**LINE, "key": "l1"},
            {**STATION, "key": "s3", "name": "苏州站", "region": "320500", "x": 120600, "y": 31300},
            {"figure": "POPULATION", "region": "370100", "value": 9437000, "asOf": "2025-12-31"}, {**STATION, "name": "核电"}]}
        upload = lambda value: ask("POST", ADMIN + "/batches", params={"fileName": "a.json"}, content=json.dumps(value).encode())
        # Nothing is there before the first publication.
        assert (await ask("GET", PATH, params={"client": "web"}))["version"] == 0
        assert (await ask("POST", ADMIN + "/publish", 409))["detail"] == "ENERGY_MAP_NOTHING_TO_PUBLISH"
        batch = await upload(package)
        assert batch["counts"] == {"NEW": 5, "PROBLEM": 1} and batch["rows"][0]["outcome"] == "PROBLEM"
        assert (await ask("POST", f"{ADMIN}/batches/{batch['id']}/apply", json={}))["status"] == "APPLIED"
        await ask("POST", f"{ADMIN}/batches/{batch['id']}/apply", 409, json={})
        assert (await upload(package))["counts"] == {"SAME": 5, "PROBLEM": 1}
        listed = await ask("GET", ADMIN + "/items", params={"content": "STATION", "region": "370000", "search": "站"})
        assert listed["total"] == 2 and listed["items"][0]["place"] == "山东省济南市"
        overview = await ask("GET", ADMIN)
        assert overview["counts"] == {"LINE": 1, "STATION": 3} and overview["waiting"] == 5 and overview["published"] is None
        done = await ask("POST", ADMIN + "/publish")
        assert done["provinces"] == [] and not done["settingsChanged"] and done["history"][0]["changedFiles"] == 6
        await db.execute("SELECT pg_sleep(0)")

        import yhcpower_platform.energy_map.routes as routes
        routes.KEEP_SECONDS = -1
        # A visitor: totals. A registered user: backbone and 山东. OEM: everything.
        see = lambda who=None: ask("GET", PATH, who=who, params={"client": "desktop"})
        read = lambda name, status=200, who=None: ask("GET", f"{PATH}/files/{name}", status, who, params={"client": "desktop"})
        guest, user, oem = await see(), await see("user"), await see("oem")
        assert (guest["view"], guest["need"], set(guest["files"])) == ("TOTALS", "REGISTERED", {"totals"})
        assert (user["view"], user["need"], set(user["files"])) == ("BACKBONE", "OEM", {"totals", "backbone", "lines-370000", "places-370000"})
        assert (oem["view"], oem["need"], len(oem["files"])) == ("FULL", None, 6)
        assert [row["open"] for row in user["provinces"]] == [False, True]
        await read("backbone", 403)
        assert (await read("places-320000", 403, "user"))["detail"] == "ENERGY_MAP_NOT_OPEN"
        await read("places-990000", 404, "oem")
        places = (await read("places-320000", who="oem"))["places"]
        assert places[0][5] == "苏州站"
        tag = (await client.get(f"{PATH}/files/totals", params={"client": "web"})).headers["etag"]
        assert (await client.get(f"{PATH}/files/totals", params={"client": "web"}, headers={"if-none-match": tag})).status_code == 304
        suzhou, jinan = places[0][0], (await read("places-370000", who="user"))["places"][0][0]
        detail = lambda no, status=200, who=None: ask("GET", f"{PATH}/items/{no}", status, who, params={"client": "web"})
        await detail(jinan, 401)
        await detail(suzhou, 403, "user")
        assert (await detail(suzhou, who="oem"))["place"] == "江苏省苏州市" and "x" not in await detail(jinan, who="user")
        await db.execute("UPDATE energy_map_use SET details=$1 WHERE user_id=$2::uuid", models.DETAILS_A_DAY, plain.user_id)
        assert (await detail(jinan, 429, "user"))["detail"] == "ENERGY_MAP_LIMIT_REACHED"

        # A change by hand waits for the next publication, survives the next upload, and touches only its province.
        before = await ask("GET", f"{ADMIN}/items/{jinan}")
        body = {key: before[key] for key in models.Item.model_fields if key in before} | {"name": "改正后", "content": "STATION"}
        after = await ask("PUT", f"{ADMIN}/items/{jinan}", json=body)
        assert after["edited"] and after["history"][0]["before"]["name"] == "测试站"
        assert (await upload(package))["counts"] == {"SAME": 4, "KEPT": 1, "PROBLEM": 1}
        package["records"][1]["name"] = "大站改名"
        batch = await upload(package)
        assert batch["counts"]["CHANGED"] == 1
        await ask("POST", f"{ADMIN}/batches/{batch['id']}/apply", json={"withNear": True})
        assert (await ask("GET", ADMIN + "/publication"))["provinces"] == [{"code": "370000", "name": "山东省", "changes": 2}]
        assert (await see("oem"))["files"] == oem["files"]
        await ask("DELETE", f"{ADMIN}/items/{suzhou}")
        settings = await ask("GET", ADMIN + "/settings")
        assert (await ask("GET", ADMIN + "/publication"))["provinces"][0]["code"] == "320000"
        await ask("POST", ADMIN + "/publish")
        fresh = (await see("oem"))["files"]
        assert {name for name in fresh if fresh[name] != oem["files"].get(name)} == {"totals", "places-370000", "places-320000"}
        assert (await read("places-370000", who="oem"))["places"][0][5] == "改正后"

        # The example province and the levels are the owner's to choose; they too count with the next publication.
        content = {**settings["content"], "exampleProvince": "320000"}
        await ask("PUT", ADMIN + "/settings", json={"expectedRevision": settings["revision"], "content": content})
        await ask("PUT", ADMIN + "/settings", 409, json={"expectedRevision": settings["revision"], "content": content})
        assert (await ask("GET", ADMIN + "/publication"))["settingsChanged"] and "places-370000" in (await see("user"))["files"]
        await ask("POST", ADMIN + "/publish")
        assert "places-370000" not in (await see("user"))["files"]
        await ask("PUT", ADMIN + "/settings", json={"expectedRevision": settings["revision"] + 1, "content": settings["content"]})
        assert await db.fetchval("SELECT count(*) FROM energy_map_file") <= 12
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            other = await asyncpg.connect(url.replace("yhcpower_app@", "yhcpower_runtime@", 1))
            try:
                await other.execute("DELETE FROM energy_map_publication")
            finally:
                await other.close()
        # Companies: only checked ones reach users, from the backbone level on.
        firm = {"fullName": "地图试验逆变器有限公司", "creditCode": "91370100MA00TEST01", "category": "MAKING", "products": "逆变器", "region": "370102", "source": "官网"}
        for wrong in ({"phone": "139 0000 0000"}, {"website": "javascript:x"}, {"creditCode": "1"}, {"serves": ["370100"]}):
            await ask("POST", ADMIN + "/companies", 422, json=firm | wrong)
        saved = await ask("POST", ADMIN + "/companies", json=firm)
        assert "已经有" in (await ask("POST", ADMIN + "/companies", 409, json=firm | {"fullName": "地图试验别名"}))["detail"]["message"]
        await ask("POST", ADMIN + "/publish")
        assert "companies" not in (await see("oem"))["files"]
        await ask("PUT", f"{ADMIN}/companies/{saved['id']}", json=firm | {"checked": True})
        book = load_workbook(BytesIO(intake.template("companies")[1]))
        heads = [str(cell.value).rstrip("*") for cell in book.worksheets[0][1]]
        for values in ({"公司全称": firm["fullName"], "分类": "设备制造", "省": "山东", "市": "济南", "区县": "历下区", "公开电话": "0531-12345678", "资料来源": "官网"},
                       {"公司全称": "地图试验设计院", "分类": "设计和施工", "省": "江苏", "服务省份": "江苏、安徽", "资料来源": "官网", "资料已核对": "是"}, {"公司全称": "x", "分类": "别的", "省": "江苏", "资料来源": "官网"}):
            book.worksheets[0].append([values.get(head) for head in heads])
        out = BytesIO()
        book.save(out)
        batch = await ask("POST", ADMIN + "/batches", params={"fileName": "c.xlsx"}, content=out.getvalue())
        assert batch["counts"] == {"CHANGED": 1, "NEW": 1, "PROBLEM": 1}, batch["rows"]
        await ask("POST", f"{ADMIN}/batches/{batch['id']}/apply", json={})
        found = await ask("GET", ADMIN + "/companies", params={"region": "370100", "search": "地图试验"})
        assert found["total"] == 1 and found["items"][0]["creditCode"] and found["items"][0]["checked"] and found["items"][0]["phone"] == "0531-12345678"
        await ask("POST", ADMIN + "/publish")
        assert len((await read("companies", who="user"))["companies"]) == 2 and "companies" not in (await see())["files"]
        await read("companies", 403)
        access.opened = "HIDE"
        assert (await ask("GET", PATH, 403, "oem", params={"client": "web"}))["detail"] == "ACCOUNT_ACCESS_REQUIRED"
        await db.close()
    asyncio.run(run())
