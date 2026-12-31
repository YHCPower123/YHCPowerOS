"""融资资料, 绿证 and 数据服务合同. All figures are invented. Set YHC_TEAMS_PG to a PostgreSQL with all migrations."""
import asyncio
from datetime import date, datetime, timedelta, timezone
import json
import os
from pathlib import Path
import random
from types import SimpleNamespace
from uuid import uuid4

from fastapi import FastAPI, Request
import httpx
import pytest

from yhcpower_platform.admin_staff import policy
from yhcpower_platform.build_records import clearing
from yhcpower_platform.financing import pack, routes
from yhcpower_platform.identity_oem.account_routes import is_account_consumer_request
from yhcpower_platform.identity_oem.account_service import AccountError
from yhcpower_platform.identity_oem.product_web_login import PACKS, WEB_ROUTES
from yhcpower_platform.power_ledger import certificates
from yhcpower_platform.power_ledger.ledger import LedgerError, text_of
from yhcpower_platform.power_ledger.repository import PowerLedgerRepository
from yhcpower_platform.projects import routes as projects
from yhcpower_platform.settlement import services
from yhcpower_platform.settlement.rules import back, last_day, month_of, today
from yhcpower_platform.upkeep.routes import create_upkeep_router

PG, ROOT = os.environ.get("YHC_TEAMS_PG", ""), Path(__file__).parents[3]
RUNTIME = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
EXAMPLE = json.loads(Path(__file__).with_name("financing_pack.json").read_text(encoding="utf-8"))
MWH = 1_000_000
postgres = pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")


def shuffled(value):
    """The same content with the keys in another order."""
    if isinstance(value, dict):
        rows = list(value.items())
        random.shuffle(rows)
        return {key: shuffled(part) for key, part in rows}
    return [shuffled(part) for part in value] if isinstance(value, list) else value


def test_the_canonical_text_is_the_agreed_one_whatever_the_order_of_keys():
    for seen in (EXAMPLE["seen"], shuffled(EXAMPLE["seen"])):
        text = pack.canonical(EXAMPLE["first"], EXAMPLE["last"], pack.sections(seen, EXAMPLE["first"], EXAMPLE["last"]))
        assert text == EXAMPLE["text"] and pack.sha256(text) == EXAMPLE["sha256"]
    assert ". " not in text and '": ' not in text and "内部备注" not in text and "内部说明" not in text

    def whole(value):
        return all(map(whole, value.values() if isinstance(value, dict) else value)) if isinstance(value, (dict, list)) else not isinstance(value, float)
    assert whole(json.loads(text))
    assert pack.milli(0.0005) == 1 and pack.milli(None) == 0 and pack.day("2026-12-31T16:00:00Z") == "2027-01-01" and pack.months_between("2025-11", "2026-02") == ["2025-11", "2025-12", "2026-01", "2026-02"]
    # Whoever may not read the ledger gets a pack that says so.
    parts = pack.sections({**EXAMPLE["seen"], "ledger": None}, "2026-03", "2026-07")
    assert parts["ledger"] is None and parts["sources"]["LEDGER"] == 1 and parts["sources"]["NONE"] == 2


def test_a_period_has_at_most_36_months():
    body = {"sha256": "a" * 64, "sections": {}}
    assert routes.PackBody(first="2024-01", last="2026-12", **body) and routes.PackBody(first="2026-12", last="2026-12", **body)
    for first, last in (("2023-12", "2026-12"), ("2026-12", "2026-11"), ("2026-13", "2026-12")):
        with pytest.raises(ValueError):
            routes.PackBody(first=first, last=last, **body)
    assert routes.CheckBody(code=" abcde-fghjk-mnpqr-23456 ", sha256="A" * 64).code == "ABCDEFGHJKMNPQR23456"
    for code in ("abc", "ABCDEFGHJKMNPQR2345", "ABCDEFGHJKMNPQR23456X", "ABCDEFGHJKMNPQR2345'"):
        with pytest.raises(ValueError):
            routes.CheckBody(code=code, sha256="a" * 64)


def test_the_apps_reach_these_pages_and_nothing_else():
    base, one = f"/api/v2/account/projects/{uuid4()}", str(uuid4())
    asks = lambda method, path: is_account_consumer_request(SimpleNamespace(method=method, url=SimpleNamespace(path=path)))
    for method, tail in (("GET", "/financing"), ("POST", "/financing"), ("DELETE", f"/financing/{one}"), ("GET", "/green"), ("POST", "/green"), ("PUT", f"/green/{one}"), ("DELETE", f"/green/{one}"),
                         ("POST", f"/green/{one}/files"), ("GET", f"/green/files/{one}")):
        assert asks(method, base + tail) and PACKS.fullmatch(f"{method} {base + tail}"), (method, tail)
    for method, tail in (("PUT", "/financing"), ("GET", f"/financing/{one}"), ("DELETE", "/green"), ("DELETE", f"/green/files/{one}"), ("GET", "/greens"), ("POST", f"/green/{one}"), ("GET", f"/green/{one}/files")):
        assert not asks(method, base + tail) and not PACKS.fullmatch(f"{method} {base + tail}"), (method, tail)
    # The question about a code is public, on the website, at the gate of the test site and in the gateways that list the pages.
    assert {("GET", "/workspace/check"), ("POST", routes.CHECK)} <= WEB_ROUTES and not asks("POST", routes.CHECK)
    source = ROOT / "services/platform-api/src/yhcpower_platform/acceptance/service.py"
    assert f"'{routes.CHECK}'" in source.read_text(encoding="utf-8")
    text = (ROOT / "deploy/site/gateway.caddy").read_text(encoding="utf-8")
    assert " /workspace/* " in text and " /api/* " in text
    # The switch and the contracts belong to the owner of the site alone, also for reading.
    staff = lambda *roles, owner=False: policy.Person("a", "示例", owner, roles)
    for path in (routes.ADMIN, services.PATH):
        assert policy.refusal(staff("FINANCE", "OPERATIONS"), "GET", path) and policy.refusal(staff("FINANCE"), "PUT", path) and policy.refusal(staff(owner=True), "PUT", path) is None


class Accounts:
    def __init__(self):
        self.used = {}

    async def authenticate(self, request):
        return {"userId": request.headers["authorization"]}

    def throttle(self, key, limit=20):
        self.used[key] = self.used.get(key, 0) + 1
        if self.used[key] > limit:
            raise AccountError("ACCOUNT_LOGIN_THROTTLED", 429)


def prior(count):
    return back(month_of(today()), count)


def first(month):
    return date.fromisoformat(month + "-01")


async def ledger_days(db, project, month, sums=None):
    """The closed days of a month, without the single records behind them."""
    sums = {"PV": 3 * MWH, "IN": MWH, "OUT": MWH, "pvOut": MWH, "load": 3 * MWH, "greenLoad": 2 * MWH, "A": 96, "B": 0, "C": 0, **(sums or {})}
    for number in range(last_day(month).day):
        await db.execute("INSERT INTO power_day(project_id,day,revision,records,last_seq,root,sums) VALUES($1,$2,1,96,1,$3,$4)", project, first(month) + timedelta(days=number), "c" * 64, json.dumps(sums))


async def wipe(db, *project_ids):
    ids = list(project_ids)
    for table in ("green_file",):
        await db.execute(f"DELETE FROM {table} WHERE use_id IN (SELECT use_id FROM power_green_use WHERE project_id=ANY($1))", ids)
    await db.execute("DELETE FROM power_green_use WHERE project_id=ANY($1)", ids)
    for table in ("power_carbon_month", "power_day", "power_reading", "power_entry", "power_bill"):
        fixed = table in ("power_carbon_month", "power_reading", "power_entry")
        if fixed:
            await db.execute(f"ALTER TABLE {table} DISABLE TRIGGER USER")
        await db.execute(f"DELETE FROM {table} WHERE project_id=ANY($1)", ids)
        if fixed:
            await db.execute(f"ALTER TABLE {table} ENABLE TRIGGER USER")
    await db.execute("DELETE FROM power_key WHERE project_id=ANY($1)", ids)
    await db.execute("DELETE FROM platform_project WHERE project_id=ANY($1)", ids)


class Stage:
    """Four people, a team with a shared project, and a project of a stranger."""
    async def __aenter__(self):
        import asyncpg
        self.db = db = await asyncpg.connect(PG)
        self.people = self.owner, self.chief, self.helper, self.stranger = [uuid4() for _ in range(4)]
        for number, person in enumerate(self.people):
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,$3,'x','ACTIVE')", person, f"f{person.hex[:20]}", f"资料测试{number}")
        self.team = await db.fetchval("INSERT INTO team(name,owner_user_id) VALUES('资料测试队',$1) RETURNING team_id", self.chief)
        await db.execute("INSERT INTO team_member(user_id,team_id,role) VALUES($1,$4,'OWNER'),($2,$4,'MEMBER'),($3,$4,'MEMBER')", self.chief, self.owner, self.helper, self.team)
        make = "INSERT INTO platform_project(project_code,name,kind,place,owner_user_id,team_id,region_code,pv_kw,storage_kwh) VALUES($1,$2,'CI','秘密园区',$3,$4,'440104',1000.5,215.12) RETURNING project_id"
        number = lambda: f"YP{uuid4().int % 10 ** 8:08d}"
        self.code, self.other_code = number(), number()
        self.project = await db.fetchval(make, self.code, "秘密厂房 & <一号>", self.owner, self.team)
        self.other = await db.fetchval(make, self.other_code, "旁边的厂房", self.stranger, None)
        self.accounts, app = Accounts(), FastAPI()

        @app.middleware("http")
        async def staff(request: Request, call_next):
            request.state.admin_person = policy.Person("staff", "示例负责人", True)
            return await call_next(request)
        app.include_router(routes.create_financing_router(RUNTIME, self.accounts))
        app.include_router(routes.create_financing_admin_router(RUNTIME))
        app.include_router(certificates.create_certificate_router(RUNTIME, self.accounts))
        app.include_router(create_upkeep_router(RUNTIME, self.accounts))
        app.include_router(projects.create_project_router(RUNTIME, self.accounts))
        app.include_router(services.create_service_router(RUNTIME))
        self.web = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t")
        self.base = f"{projects.PATH}/{self.project}"
        return self

    async def ask(self, person, method, path, body=None):
        answer = await self.web.request(method, path if path.startswith("/api") else self.base + path, json=body, headers={"Authorization": str(person)} if person else {})
        return answer.json() if answer.status_code == 200 else answer.json()["detail"]

    async def __aexit__(self, *_):
        await self.web.aclose()
        db = self.db
        await db.execute("DELETE FROM data_service_receipt WHERE reverses IS NOT NULL")
        await db.execute("DELETE FROM data_service_receipt")
        await db.execute("DELETE FROM data_service_contract")
        await db.execute("DELETE FROM financing_check")
        await db.execute("UPDATE financing_setting SET open=true,changed_by=''")
        await wipe(db, self.project, self.other)
        await db.execute("DELETE FROM team WHERE team_id=$1", self.team)
        await db.execute("DELETE FROM product_user_account WHERE user_id=ANY($1)", self.people)
        await db.close()


async def fill(stage):
    """A building record, a device, bills, shares, typed months, two months of the ledger and a certificate."""
    db, project = stage.db, stage.project
    await db.execute("INSERT INTO project_stage(project_id,stage) VALUES($1,'BUILD'),($1,'RUN')", project)
    step = await db.fetchval("INSERT INTO build_step(project_id,position,name,mark,fields,answers,state,done_by,done_at,confirmed_by,confirmed_at) VALUES($1,1,'并网验收','GRID','[]','{}','DONE',$2,now(),$2,now()) RETURNING step_id", project, stage.owner)
    await db.execute("INSERT INTO build_file(step_id,kind,name,mime,bytes,sha256,place,uploaded_by) VALUES($1,'FILE','验收单.pdf','application/pdf',9,$2,'DISK',$3)", step, "e" * 64, stage.owner)
    await db.execute("INSERT INTO project_device(project_id,created_by,kind,name,brand,serials,quantity,warranty_until,note) VALUES($1,$2,'INVERTER','逆变器','示例牌',$3,2,'2036-01-01','内部备注')", project, stage.owner, ["A1", "A2"])
    for month, state, total in ((prior(3), "CONFIRMED", 30_000), (prior(2), "ISSUED", 40_000)):
        bill = await db.fetchval("INSERT INTO sale_bill(project_id,month,body,total_fen,state,issued_on,due_on) VALUES($1,$2,$3,$4,$5,$2,$2) RETURNING bill_id", project, first(month),
                                 json.dumps({"lines": [{"wh": 60 * MWH}], "surplus": {"wh": 40 * MWH}, "energy": {"from": "HAND"}, "byHand": state == "ISSUED"}), total, state)
        await db.execute("INSERT INTO sale_receipt(bill_id,amount_fen,day) VALUES($1,10000,$2)", bill, first(month))
    party = await db.fetchval("INSERT INTO sale_party(project_id,name) VALUES($1,'甲公司') RETURNING party_id", project)
    await db.execute("INSERT INTO sale_share(project_id,from_day,parties,deductions,created_by) VALUES($1,$2,$3,'[]',$4)", project, first(prior(6)), json.dumps([{"party": str(party), "bps": 10000}]), stage.owner)
    await db.execute("INSERT INTO post_review(project_id,start_day,changed_by) VALUES($1,$2,$3)", project, first(prior(4)), stage.owner)
    await db.execute("INSERT INTO post_review_month(project_id,month,generation_wh,included,created_by) VALUES($1,$2,$3,false,$4)", project, first(prior(4)), 50 * MWH, stage.owner)
    # The review looks for a reading before it takes the ledger.
    key, at = uuid4().hex[:16], datetime.combine(first(prior(1)), datetime.min.time(), timezone(timedelta(hours=8)))
    await db.execute("INSERT INTO power_key(key_id,project_id,algorithm,public_key) VALUES($1,$2,'Ed25519',$3)", key, project, "a" * 64)
    await db.execute("INSERT INTO power_entry(project_id,seq,day,start_at,end_at,body,fingerprint,key_id,signature) VALUES($1,1,$2,$3,$4,'{}',$5,$6,$7)", project, first(prior(1)), at, at + timedelta(minutes=15), uuid4().hex * 2, key, "b" * 128)
    await db.execute("INSERT INTO power_reading(project_id,seq,role,start_wh,end_wh) VALUES($1,1,'PV',0,1)", project)
    await ledger_days(db, project, prior(1))


async def made(stage, person, first_month, last_month):
    """What the program of the user would send, from what the pages answer to this person."""
    import asyncpg
    connection = await asyncpg.connect(RUNTIME)
    try:
        seen = await routes.seen_by(connection, PowerLedgerRepository(RUNTIME), person, stage.project)
    finally:
        await connection.close()
    parts = pack.sections(json.loads(json.dumps(seen)), first_month, last_month)
    text = pack.canonical(first_month, last_month, parts)
    return text, {"first": first_month, "last": last_month, "sha256": pack.sha256(text), "sections": {name: pack.sha256(text_of(part)) for name, part in parts.items()}}


@postgres
def test_postgres_a_code_is_only_given_for_what_the_platform_has(monkeypatch):
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")

    async def run():
        async with Stage() as stage:
            ask, db = stage.ask, stage.db
            await fill(stage)
            empty = await ask(stage.owner, "GET", "/financing")
            assert empty == {"canMake": True, "retired": False, "lastMonth": prior(1), "mostMonths": 36, "open": True, "packs": []}
            assert await ask(None, "GET", "/financing") == "ACCOUNT_SIGN_IN_REQUIRED" and await ask(stage.stranger, "GET", "/financing") == "PROJECT_UNKNOWN" and await ask(stage.helper, "GET", "/financing") == "BUILD_PACK_NOT_ALLOWED"
            text, body = await made(stage, stage.owner, prior(5), prior(1))
            assert await ask(stage.helper, "POST", "/financing", body) == "BUILD_PACK_NOT_ALLOWED" and await ask(stage.stranger, "POST", "/financing", body) == "PROJECT_UNKNOWN"
            value = json.loads(text)["sections"]
            assert value["sources"] == {"LEDGER": 1, "BILL": 2, "HAND": 1, "NONE": 1, "bills": 2, "billsByHand": 1} and value["bills"]["collected"] == 285_714
            assert value["project"]["pvW"] == 1_000_500 and value["build"]["grid"][0]["files"] == [{"name": "验收单.pdf", "bytes": 9, "sha256": "e" * 64}] and value["ledger"][0]["pvWh"] == 3 * MWH * last_day(prior(1)).day
            assert "资料测试" not in text and "内部备注" not in text and str(stage.owner) not in text
            done = await ask(stage.owner, "POST", "/financing", body)
            code, row = done["code"], done["packs"][0]
            assert len(code) == 23 and done["differs"] == [] and row["codeEnd"] == code[-4:] and (row["from"], row["to"], row["sha256"], row["sources"]) == (prior(5), prior(1), body["sha256"], value["sources"])
            # Only the fingerprint of the code is kept, and nothing of the content.
            kept = str(dict(await db.fetchrow("SELECT * FROM financing_pack WHERE project_id=$1", stage.project)))
            assert code not in kept and code.replace("-", "") not in kept and "验收" not in kept and "code" not in await ask(stage.owner, "GET", "/financing")
            # A record that changes afterwards makes the old text wrong, and the answer names the part.
            await db.execute("UPDATE project_device SET name='别的逆变器' WHERE project_id=$1", stage.project)
            refused = await ask(stage.owner, "POST", "/financing", body)
            assert refused["code"] is None and refused["differs"] == ["devices"] and len(refused["packs"]) == 1
            await db.execute("INSERT INTO sale_receipt(bill_id,amount_fen,day) SELECT bill_id,1,month FROM sale_bill WHERE project_id=$1 AND state='ISSUED'", stage.project)
            # The review counts what was received as money, so it changes with the bill.
            assert (await ask(stage.owner, "POST", "/financing", body))["differs"] == ["devices", "bills", "review"]
            _, fresh = await made(stage, stage.owner, prior(5), prior(1))
            assert (await ask(stage.owner, "POST", "/financing", {**fresh, "sha256": "0" * 64}))["differs"] == ["all"]
            assert len((await ask(stage.owner, "POST", "/financing", fresh))["packs"]) == 2
            # Who manages the team makes one too, without the ledger, which only the owner of the project may read.
            text, body = await made(stage, stage.chief, prior(5), prior(1))
            assert json.loads(text)["sections"]["ledger"] is None and (await ask(stage.chief, "POST", "/financing", body))["code"]
            assert await ask(stage.owner, "POST", "/financing", {**fresh, "last": prior(0)}) == "BUILD_PACK_MONTH_OPEN"
            assert await ask(stage.owner, "POST", "/financing", fresh) == "BUILD_PACK_WAIT"   # Seven within a minute.

            # The public question.
            question = lambda sha, asked=code: ask(None, "POST", routes.CHECK, {"code": asked, "sha256": sha})
            same = await question(row["sha256"])
            assert same == {"result": "SAME", "createdAt": row["createdAt"], "from": prior(5), "to": prior(1)}
            different = await question("1" * 64, code.lower().replace("-", " "))
            assert different == {**same, "result": "DIFFERENT"} and await question(row["sha256"], "ABCDE" * 4) == {"result": "GONE"}
            for answer in (same, different):
                assert not any(word in str(answer) for word in ("秘密", stage.code, str(stage.project), "资料测试", row["id"]))
            listed = next(one for one in (await ask(stage.owner, "GET", "/financing"))["packs"] if one["id"] == row["id"])
            assert (listed["checks"], listed["different"]) == (2, 1) and listed["checkedAt"]
            assert await ask(stage.stranger, "DELETE", f"/financing/{row['id']}") == "PROJECT_UNKNOWN" and await ask(stage.helper, "DELETE", f"/financing/{row['id']}") == "BUILD_PACK_NOT_ALLOWED" and await ask(stage.owner, "DELETE", f"/financing/{uuid4()}") == "BUILD_PACK_UNKNOWN"
            revoked = await ask(stage.chief, "DELETE", f"/financing/{row['id']}")
            assert next(one for one in revoked["packs"] if one["id"] == row["id"])["revokedAt"] and await question(row["sha256"]) == {"result": "GONE"}
            assert [one["result"] for one in await db.fetch("SELECT result FROM financing_check ORDER BY check_id")] == ["SAME", "DIFFERENT", "GONE", "GONE"]
            assert {name for name in dict(await db.fetchrow("SELECT * FROM financing_check LIMIT 1"))} == {"check_id", "pack_id", "result", "checked_at"}

            # Limits: ten questions of one address a minute, thirty of one code an hour.
            for _ in range(6):
                assert (await question("1" * 64))["result"] == "GONE"
            assert await question("1" * 64) == "FINANCING_CHECK_LIMIT"
            stage.accounts.used.clear()
            _, body = await made(stage, stage.owner, prior(2), prior(2))
            latest = await ask(stage.owner, "POST", "/financing", body)
            await db.execute("INSERT INTO financing_check(pack_id,result) SELECT $1::uuid,'SAME' FROM generate_series(1,30)", latest["packs"][0]["id"])
            assert await question(body["sha256"], latest["code"]) == "FINANCING_CHECK_LIMIT"
            await db.execute("UPDATE financing_check SET checked_at=now()-interval '2 hours'")
            assert (await question(body["sha256"], latest["code"]))["result"] == "SAME"
            await db.execute("INSERT INTO financing_check(result,checked_at) VALUES('GONE',now()-interval '91 days')")
            await question("1" * 64, "ABCDE" * 4)
            assert await db.fetchval("SELECT count(*) FROM financing_check WHERE checked_at<now()-interval '90 days'") == 0

            # The switch of the admin: closed, only somebody who signed in may ask.
            seen = await ask(None, "GET", routes.ADMIN)
            assert seen["open"] and seen["packs"] == 4 and seen["revoked"] == 1 and seen["last30Days"]["same"] >= 1
            shut = await ask(None, "PUT", routes.ADMIN, {"open": False})
            assert not shut["open"] and shut["changedBy"] == "示例负责人" and not (await ask(stage.owner, "GET", "/financing"))["open"]
            assert await question(body["sha256"], latest["code"]) == "ACCOUNT_SIGN_IN_REQUIRED"
            assert (await ask(stage.stranger, "POST", routes.CHECK, {"code": latest["code"], "sha256": body["sha256"]}))["result"] == "SAME"
            import asyncpg
            connection = await asyncpg.connect(RUNTIME)
            for statement in ("UPDATE financing_pack SET sha256=repeat('0',64)", "DELETE FROM financing_pack", "DELETE FROM financing_check", "UPDATE financing_check SET result='SAME'"):
                with pytest.raises(asyncpg.InsufficientPrivilegeError):
                    await connection.execute(statement)
            await connection.close()
            await db.execute("UPDATE platform_project SET retired_on=current_date WHERE project_id=$1", stage.project)
            stage.accounts.used.clear()
            assert await ask(stage.owner, "POST", "/financing", body) == "PROJECT_RETIRED" and (await ask(stage.owner, "DELETE", f"/financing/{latest['packs'][0]['id']}"))["packs"][0]["revokedAt"]
    asyncio.run(run())


@postgres
def test_postgres_a_certificate_counts_once_and_gives_a_booked_month_a_new_revision(monkeypatch, tmp_path):
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    monkeypatch.setenv("YHCPOWER_BUILD_FILES_DIR", str(tmp_path))
    monkeypatch.setattr("yhcpower_platform.build_records.storage.place_now", lambda: "DISK")

    async def factor(self, c, project, month):   # The published factor of the province is not what is tested here.
        from yhcpower_platform.power_ledger import carbon
        return carbon.factor_text("示例省", "AVERAGE", 500_000, year=2024, source="示例")
    monkeypatch.setattr(PowerLedgerRepository, "_factor", factor)

    async def run():
        async with Stage() as stage:
            ask, db, month = stage.ask, stage.db, prior(2)
            days = last_day(month).day
            await ledger_days(db, stage.project, month)
            store = PowerLedgerRepository(RUNTIME)
            await store.save_bill(str(stage.project), first(month), days * MWH, days * MWH)
            booked = lambda: db.fetch("SELECT revision,body FROM power_carbon_month WHERE project_id=$1 ORDER BY revision", stage.project)
            before = await booked()
            assert len(before) == 1
            day = today().isoformat()
            body = lambda kind, document, count=2, **more: {"kind": kind, "month": month, "document": document, "count": count, "day": day, **more}
            add = lambda person, *what, **more: ask(person, "POST", "/green", body(*what, **more))
            for person, reason in ((None, "ACCOUNT_SIGN_IN_REQUIRED"), (stage.stranger, "PROJECT_UNKNOWN"), (stage.helper, "BUILD_GREEN_NOT_ALLOWED")):
                assert await add(person, "CERT_ISSUED", "GEC-0001") == await ask(person, "GET", "/green") == reason
            # Issued, and used by the own consumer: registered, and the carbon month stays word for word as it was.
            until = (today() + timedelta(days=20)).isoformat()
            page = await add(stage.owner, "CERT_ISSUED", "gec-0001", 5, validUntil=until)
            assert page["months"] == [{"month": month, "pvWh": 3 * days * MWH, "outWh": days * MWH, "boughtWh": days * MWH, "revision": 1}] and page["items"][0]["document"] == "GEC-0001" and page["items"][0]["wh"] == 5 * MWH
            await add(stage.chief, "CERT_ISSUED", "GEC-0002", 3)
            assert len((await add(stage.owner, "CERT_KEPT", "GEC-0002", 3))["items"]) == 3
            assert await booked() == before
            # The end of the days of GEC-0001 is a reminder, that is dealt with here and not among the typed dates.
            dates = (await ask(stage.owner, "GET", "/upkeep"))["dates"]
            assert [(row["title"], row["dueOn"], row["certificate"], row["canChange"]) for row in dates] == [("绿证 GEC-0001", until, True, False)]
            due = lambda: ask(stage.owner, "GET", projects.PATH)
            assert [row["title"] for row in (await due())["dues"]] == ["绿证 GEC-0001"]
            assert await db.fetchval("SELECT public.project_due_remind((current_date+time '10:00') AT TIME ZONE 'Asia/Shanghai')") is not None
            issued = page["items"][0]["id"]
            handled = await ask(stage.owner, "PUT", f"/green/{issued}", {"handled": True})
            assert next(item for item in handled["items"] if item["id"] == issued)["handledOn"] == day
            assert (await due())["dues"] == []
            await ask(stage.owner, "PUT", f"/green/{issued}", {"handled": False})

            # Sold: leaves the green electricity of the owner in a new revision; the old text stays.
            sold = await add(stage.owner, "CERT_SOLD", "GEC-0001", 5)
            after = await booked()
            assert [row["revision"] for row in after] == [1, 2] and after[0]["body"] == before[0]["body"] and sold["months"][0]["revision"] == 2
            old, new = (json.loads(row["body"]) for row in after)
            assert new["green"] == [["CERT_SOLD", 5 * MWH, "GEC-0001"]] and old["grams"]["sold"] - new["grams"]["sold"] == 5 * 500_000 and {**new["grams"], "sold": 0} == {**old["grams"], "sold": 0}
            assert (await due())["dues"] == [] and await db.fetchval("SELECT count(*) FROM project_due_item WHERE project_id=$1", stage.project) == 0
            # One number once on the whole platform.
            other = lambda *what, **more: ask(stage.stranger, "POST", f"{projects.PATH}/{stage.other}/green", body(*what, **more))
            for taken in (await add(stage.owner, "CERT_SOLD", "GEC-0001"), await add(stage.owner, "CERT_KEPT", "GEC-0001"), await add(stage.owner, "CERT_ISSUED", "GEC-0002"),
                          await other("CERT_ISSUED", "GEC-0001"), await other("CERT_SOLD", "GEC-0001"), await other("CERT_USED", "GEC-0002")):
                assert taken == "BUILD_GREEN_TAKEN"
            await add(stage.owner, "CERT_ISSUED", "GEC-0003", 2)
            assert await other("CERT_SOLD", "GEC-0003") == "BUILD_GREEN_TAKEN" and await add(stage.owner, "CERT_SOLD", "GEC-0003", 3) == "BUILD_GREEN_TOO_MUCH" and await add(stage.owner, "CERT_USED", "GEC-0003") == "BUILD_GREEN_OWN"
            assert isinstance(await other("CERT_USED", "GEC-0001", 5), dict)   # Sold by the one, used by the other.
            assert await add(stage.owner, "CERT_SOLD", "GEC-9", days) == "BUILD_GREEN_TOO_MUCH" and (await booked()) == after
            for wrong, reason in (({"month": prior(0)}, "BUILD_GREEN_MONTH_OPEN"), ({"day": (today() + timedelta(days=1)).isoformat()}, "BUILD_GREEN_DAYS")):
                assert await ask(stage.owner, "POST", "/green", {**body("CERT_ISSUED", "GEC-10"), **wrong}) == reason
            for wrong in ({"count": 0}, {"count": 1.5}, {"document": "号"}, {"validUntil": "2020-01-01"}, {"kind": "CERT_BOUGHT"}, {"price": 1}, {"kind": "CERT_SOLD", "validUntil": until}):
                assert isinstance(await ask(stage.owner, "POST", "/green", {**body("CERT_ISSUED", "GEC-10"), **wrong}), list)

            # The admin sees and repeats what the owner registered, but does not take it back.
            month_view = lambda: store.project(str(stage.project), str(stage.owner))
            assert [use["document"] for use in (await month_view())["months"][0]["carbon"]["green"]] == ["GEC-0001"]
            await store.save_green(str(stage.project), first(month), [("CERT_SOLD", 5 * MWH, "GEC-0001"), ("CERT_USED", MWH, "平台登记的一张")])
            assert len(await booked()) == 3
            with pytest.raises(LedgerError, match="POWER_GREEN_BY_OWNER"):
                await store.save_green(str(stage.project), first(month), [])
            page = await ask(stage.owner, "GET", "/green")
            row = {item["document"]: item for item in page["items"] if item["kind"] != "CERT_ISSUED"}
            assert await ask(stage.owner, "DELETE", f"/green/{row['平台登记的一张']['id']}") == "BUILD_GREEN_BY_PLATFORM" and len(page["items"]) == 6
            # Taken back: issued only after what left; the month gets its next revision and the number is free.
            assert await ask(stage.owner, "DELETE", f"/green/{issued}") == "BUILD_GREEN_LEFT"
            gone = await ask(stage.owner, "DELETE", f"/green/{row['GEC-0001']['id']}")
            assert [item["void"] for item in gone["items"] if item["document"] == "GEC-0001"] == [False, True] and json.loads((await booked())[-1]["body"])["green"] == [["CERT_USED", MWH, "平台登记的一张"]]
            assert isinstance(await add(stage.owner, "CERT_SOLD", "GEC-0001", 4), dict)
            assert len(await booked()) == 5 and await ask(stage.owner, "DELETE", f"/green/{row['GEC-0001']['id']}") == "BUILD_GREEN_UNKNOWN"

            # The paper, with the rules of 工程记录.
            send = lambda person, kind="application/pdf", data=b"%PDF-1", use=issued: stage.web.post(f"{stage.base}/green/{use}/files", params={"name": "核发凭证.pdf"}, content=data, headers={"Authorization": str(person), "Content-Type": kind})
            sent = (await send(stage.owner)).json()
            file = next(item for item in sent["items"] if item["id"] == issued)["files"][0]
            assert (file["name"], file["bytes"], file["onServer"]) == ("核发凭证.pdf", 6, True)
            assert (await send(stage.helper)).json()["detail"] == "BUILD_GREEN_NOT_ALLOWED" and (await send(stage.owner, "text/html")).status_code == 415 and (await send(stage.owner, data=b"")).status_code == 422
            read = lambda person: stage.web.get(f"{stage.base}/green/files/{file['id']}", headers={"Authorization": str(person)})
            assert (await read(stage.chief)).content == b"%PDF-1" and (await read(stage.helper)).status_code == 403 and (await read(stage.stranger)).status_code == 404
            assert await db.fetchval("SELECT build_space_used($1)", stage.chief) == 6   # In the room of the owner of the team.
            await db.execute("UPDATE green_file SET keep_until=now()-interval '1 day' WHERE file_id=$1::uuid", file["id"])
            await clearing.clear(RUNTIME)
            assert (await read(stage.owner)).json()["detail"] == "BUILD_FILE_NOT_ON_SERVER"
    asyncio.run(run())


@postgres
def test_postgres_service_contracts_are_written_down_and_never_rewritten(monkeypatch):
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")

    async def run():
        async with Stage() as stage:
            db, path = stage.db, services.PATH
            ask = lambda method, tail="", body=None: stage.ask(None, method, path + tail, body)
            party = await db.fetchval("INSERT INTO fee_party(party_id,name) VALUES(gen_random_uuid(),'资料测试公司') RETURNING party_id")
            try:
                body = {"company": "示例融资公司", "title": "数据服务合同 01", "basis": "FINANCING", "baseFen": 1_000_000_05, "rateBps": 33, "projects": [stage.code.lower(), stage.other_code], "note": "示例"}
                made_ = await ask("POST", "", body)
                row = made_["contracts"][0]
                assert (row["customer"], row["dueFen"], row["openFen"], row["state"], len(row["projects"])) == ("示例融资公司", 330_000, 330_000, "DRAFT", 2) and {"id": str(party), "name": "资料测试公司"} in made_["parties"]
                assert await ask("POST", "", {**body, "projects": ["YP99999999"]}) == "SERVICE_PROJECT_UNKNOWN" and await ask("POST", "", {**body, "company": None, "partyId": str(uuid4())}) == "SERVICE_CUSTOMER_UNKNOWN"
                for wrong in ({"rateBps": 0}, {"rateBps": 10001}, {"baseFen": 0}, {"baseFen": 1.5}, {"company": None}, {"partyId": str(party)}, {"basis": "RETURN"}, {"company": "  "}):
                    assert isinstance(await ask("POST", "", {**body, **wrong}), list), wrong
                tail = f"/{row['id']}"
                changed = (await ask("PUT", tail, {**body, "company": None, "partyId": str(party), "baseFen": 50, "rateBps": 100, "projects": [stage.code], "expectedRevision": 1}))["contracts"][0]
                assert (changed["customer"], changed["dueFen"], changed["revision"], [one["code"] for one in changed["projects"]]) == ("资料测试公司", 1, 2, [stage.code])   # Half a 分 goes up.
                assert await ask("PUT", tail, {**body, "expectedRevision": 1}) == "FEE_CHANGED"
                assert (await ask("PUT", tail, {**body, "expectedRevision": 2}))["contracts"][0]["dueFen"] == 330_000
                money = {"amountFen": 200_000, "day": today().isoformat(), "bankRef": "示例流水 1"}
                assert await ask("POST", tail + "/receipts", money) == "SERVICE_NOT_SIGNED" and await ask("PUT", tail + "/state", {"state": "SIGNED", "expectedRevision": 3}) == "SERVICE_SIGNED_ON"
                assert (await ask("PUT", tail + "/state", {"state": "SIGNED", "signedOn": today().isoformat(), "expectedRevision": 3}))["contracts"][0]["signedOn"] == today().isoformat()
                assert await ask("PUT", tail, {**body, "rateBps": 34, "expectedRevision": 4}) == "SERVICE_SIGNED" and (await ask("PUT", tail, {**body, "note": "改备注", "expectedRevision": 4}))["contracts"][0]["note"] == "改备注"
                paid = (await ask("POST", tail + "/receipts", money))["contracts"][0]
                assert (paid["receivedFen"], paid["openFen"]) == (200_000, 130_000) and await ask("PUT", tail + "/state", {"state": "DRAFT", "expectedRevision": 5}) == "SERVICE_HAS_RECEIPTS"
                assert await ask("POST", tail + "/receipts", {**money, "day": (today() + timedelta(days=1)).isoformat()}) == "SERVICE_RECEIPT_DAY"
                line = paid["receipts"][0]["id"]
                undone = (await ask("POST", tail + f"/receipts/{line}/back", {"note": "记错了"}))["contracts"][0]
                assert undone["receivedFen"] == 0 and [(one["fen"], one["back"], one["takenBack"]) for one in undone["receipts"]] == [(200_000, False, True), (-200_000, True, False)]
                assert await ask("POST", tail + f"/receipts/{line}/back", {}) == await ask("POST", tail + f"/receipts/{undone['receipts'][1]['id']}/back", {}) == "SERVICE_RECEIPT_UNKNOWN"
                assert (await ask("PUT", tail + "/state", {"state": "ENDED", "expectedRevision": 5}))["contracts"][0]["state"] == "ENDED"
                import asyncpg
                connection = await asyncpg.connect(RUNTIME)
                for statement in ("UPDATE data_service_receipt SET amount_fen=1", "DELETE FROM data_service_receipt", "DELETE FROM data_service_contract"):
                    with pytest.raises(asyncpg.InsufficientPrivilegeError):
                        await connection.execute(statement)
                await connection.close()
            finally:
                await db.execute("DELETE FROM data_service_receipt WHERE reverses IS NOT NULL")
                await db.execute("DELETE FROM data_service_receipt")
                await db.execute("DELETE FROM data_service_contract")
                await db.execute("DELETE FROM fee_party WHERE party_id=$1", party)
    asyncio.run(run())


@postgres
def test_postgres_the_step_back_stops_while_there_are_records():
    async def run():
        import asyncpg
        down = (ROOT / "database/postgres/migrations/000198_financing_pack.down.sql").read_text(encoding="utf-8")
        async with Stage() as stage:
            await stage.db.execute("INSERT INTO power_green_use(project_id,month,kind,wh,document,by_owner) VALUES($1,'2026-01-01','CERT_ISSUED',1000000,$2,true)", stage.project, uuid4().hex)
            with pytest.raises(asyncpg.RaiseError, match="FINANCING_RECORDS_EXIST"):
                await stage.db.execute(down)
            await stage.db.execute("ROLLBACK")
    asyncio.run(run())
