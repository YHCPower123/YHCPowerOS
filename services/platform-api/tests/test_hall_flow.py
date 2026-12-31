"""项目大厅: who sees what, the way from a draft to the last share, and the money. Every ratio and amount is invented."""
import asyncio
from datetime import timedelta
import json
import os
from types import SimpleNamespace
from uuid import uuid4

from fastapi import FastAPI
import httpx
import pytest

from yhcpower_platform.admin_staff.policy import Person, change, refusal
from yhcpower_platform.build_records import clearing, storage
from yhcpower_platform.build_records.routes import create_build_router
from yhcpower_platform.identity_oem.account_routes import is_account_consumer_request
from yhcpower_platform.identity_oem.product_web_login import HALL
from yhcpower_platform.project_hall import admin, demo, rules
from yhcpower_platform.project_hall.routes import PATH, create_hall_router
from yhcpower_platform.projects import routes as projects
from yhcpower_platform.settlement.rules import today

PG = os.environ.get("YHC_TEAMS_PG")
RATIOS = (700, 500, 900, 300, 1100, 800, 1200, 600, 1300, 400, 2200)
RULE = {"roles": [{"key": key, "name": name, "bps": bps} for (key, name), bps in zip(rules.ROLES, RATIOS)], "fallback": "OPERATOR",
        "bands": {"upToFen": [1_000_00, 5_000_00], "bps": [900, 700, 300]}, "payDays": 15, "account": {"bank": "示例银行", "name": "示例运营公司", "number": "0000 1111"}}


def test_bands_and_shares_add_up():
    bands = RULE["bands"]
    assert [rules.fee_bps(bands, fen) for fen in (1, 1_000_00, 1_000_01, 5_000_00, 5_000_01)] == [900, 700 + 200, 700, 700, 300]
    for whole, pieces in ((100_001, (33_333, 33_334, 33_334)), (777_777, (1, 777_776)), (99_999, (99_999,))):
        received = taken = given = 0
        for piece in pieces:
            cut, parts = rules.shares(RULE, whole, received, taken, piece, {"SURVEY"})
            assert cut + sum(fen for _, _, fen in parts) == piece
            assert {to for _, to, _ in parts} <= {"SURVEY", "OPERATOR"}   # Nobody holds the others.
            received, taken, given = received + piece, taken + cut, given + sum(fen for _, _, fen in parts)
        # Several receipts together keep the fee of the whole, not the sum of rounded pieces.
        assert taken == (whole * rules.fee_bps(bands, whole) + 5000) // 10000 and taken + given == whole


def test_a_rule_says_what_is_missing():
    assert rules.problems(admin.EMPTY) == ["RATIOS", "BANDS", "ACCOUNT"] and [role["name"] for role in admin.EMPTY["roles"]][0] == "项目首录"
    assert all(role["bps"] is None for role in admin.EMPTY["roles"]) and rules.problems(RULE) == []
    assert rules.problems(RULE | {"fallback": "NOBODY"}) == ["FALLBACK"]
    assert rules.problems(RULE | {"roles": RULE["roles"][:-1]}) == ["ROLES", "RATIOS", "FALLBACK"]
    assert rules.problems(RULE | {"bands": {"upToFen": [5, 5], "bps": [1, 2, 3]}}) == ["BANDS"]


def test_the_generated_name_and_the_district():
    assert rules.generated("320506", "CI", rules.size(2400, 0, 0)) == "苏州市吴中区 工商业光伏 2.4 MW"
    assert rules.size(860, 0, 2000) == "860 kW / 2 MWh" and rules.size(0, 0, 0) == "" and rules.size(150000, 0, 0) == "150 MW"
    assert rules.district("320506003012") == "320506"   # A street is not told.
    assert rules.district("320500") == rules.district("999999") == rules.district(None) == ""
    assert rules.generated("110105", "STORAGE", "1 MWh") == "北京市朝阳区 储能 1 MWh"


def test_the_apps_reach_the_hall_and_nothing_else():
    a, b = str(uuid4()), str(uuid4())
    one = f"/listings/{a}"
    yes = [("GET", ""), ("GET", "/map"), ("GET", one), ("GET", f"{one}/files/{b}"), ("POST", "/accept"), ("POST", "/listings"), ("PUT", one), ("PUT", f"{one}/files/{b}"), ("PUT", f"{one}/roles/{b}"),
           *(("DELETE", f"{one}/{part}/{b}") for part in ("files", "roles", "quotes")), *(("POST", f"{one}/{part}") for part in ("submit", "withdraw", "invite", "choose", "roles", "deposit", "quotes", "files"))]
    no = [("DELETE", one), ("POST", "/map"), ("POST", f"{one}/sign"), ("POST", f"{one}/receipts"), ("GET", "/rule"), ("GET", one + "/"), ("PUT", f"{one}/quotes/{b}"), ("POST", ""), ("GET", "/listings/..%2f")]
    for calls, fine in ((yes, True), (no, False)):
        for method, tail in calls:
            assert bool(is_account_consumer_request(SimpleNamespace(method=method, url=SimpleNamespace(path=PATH + tail), headers={}, query_params={}))) == fine, (method, tail)
            assert bool(HALL.fullmatch(f"{method} {PATH}{tail}")) == fine, (method, tail)


def test_who_of_our_staff_does_what():
    a, b = uuid4(), uuid4()
    finance, operations = Person("1", "财务", roles=("FINANCE",)), Person("2", "运营", roles=("OPERATIONS",))
    listing, money = f"{demo.ADMIN}/listings/{a}", f"{demo.ADMIN}/money/{a}"
    for path in ("/deposits", "/deposits/back", "/receipts", "/payouts", f"/lines/{b}/back"):
        assert refusal(finance, "POST", money + path) is None and refusal(operations, "POST", money + path) == "ADMIN_ROLE_REQUIRED"
        assert change("POST", money + path)[0] == "项目大厅到账和付款"
    for method, path in (("POST", "/check"), ("POST", "/sign"), ("POST", "/roles"), ("PUT", f"/roles/{b}"), ("DELETE", f"/roles/{b}")):
        assert refusal(operations, method, listing + path) is None and refusal(finance, method, listing + path) == "ADMIN_ROLE_REQUIRED"
    # Neither reads what the other works with, and the ratios are for the owner alone.
    assert refusal(finance, "GET", demo.ADMIN + "/listings") == refusal(operations, "GET", demo.ADMIN + "/money") == "ADMIN_ROLE_REQUIRED"
    for person in (finance, operations):
        assert {refusal(person, method, demo.ADMIN + path) for method, path in (("GET", "/rule"), ("PUT", "/rule"), ("POST", "/rule/publish"), ("POST", "/samples"), ("GET", "/grants"))} == {"ADMIN_OWNER_REQUIRED"}


class Accounts:
    async def authenticate(self, request):
        return {"userId": request.headers["authorization"]}


@pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")
def test_postgres_from_the_draft_to_the_last_share(monkeypatch, tmp_path):
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    monkeypatch.setenv(storage.FOLDER, str(tmp_path))
    monkeypatch.setattr(storage, "place_now", lambda: storage.DISK)
    monkeypatch.setattr(admin, "person_of", lambda request: Person("1", "示例财务", owner=True))
    owner, payer, guest, stranger, surveyor, outsider, mate, loser = everybody = [uuid4() for _ in range(8)]
    secret = ("三号车间", "示例路 77 号", "120.6312", "31.2645", "大厅测试0", "仅供内部的说明", "电费单原件")

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        await db.execute("DELETE FROM hall_listing; ALTER TABLE hall_rule DISABLE TRIGGER USER; DELETE FROM hall_rule; ALTER TABLE hall_rule ENABLE TRIGGER USER")
        for number, person in enumerate(everybody):
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,$3,'x','ACTIVE')", person, f"h{person.hex[:20]}", f"大厅测试{number}")
            if person != outsider:
                await db.execute("INSERT INTO project_hall_grant(user_id) VALUES($1)", person)
        team = await db.fetchval("INSERT INTO team(name,owner_user_id) VALUES('示例勘察队',$1) RETURNING team_id", surveyor)
        await db.execute("INSERT INTO team_member(user_id,team_id,role) VALUES($1,$2,'OWNER')", surveyor, team)
        crew = await db.fetchval("INSERT INTO team(name,owner_user_id) VALUES('示例业主队',$1) RETURNING team_id", owner)
        await db.execute("INSERT INTO team_member(user_id,team_id,role) VALUES($1,$3,'OWNER'),($2,$3,'MEMBER')", owner, mate, crew)
        project = await db.fetchval("INSERT INTO platform_project(project_code,name,kind,owner_user_id,team_id,place,pv_kw) VALUES($1,'三号车间','CI',$2,$3,'示例路 77 号',2400) RETURNING project_id", f"YP{uuid4().int % 10**8:08d}", owner, crew)
        await db.execute("INSERT INTO project_stage(project_id,stage) VALUES($1,'PLAN')", project)
        store = demo.DemoAccounts(runtime)
        app = FastAPI()
        app.include_router(create_hall_router(runtime, Accounts(), None, store))
        app.include_router(admin.create_hall_admin_router(runtime))
        app.include_router(projects.create_project_router(runtime, Accounts()))
        app.include_router(create_build_router(runtime, Accounts()))
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
                async def ask(person, method="GET", tail="", body=None, code=200, base=PATH, **more):
                    answer = await web.request(method, base + tail, headers={"authorization": str(person), **more.pop("headers", {})}, json=body, **more)
                    assert answer.status_code == code, (method, tail, answer.status_code, answer.text)
                    return answer.json() if "json" in answer.headers.get("content-type", "") else answer

                async def desk(method="GET", tail="", body=None, code=200):
                    return await ask("staff", method, tail, body, code, demo.ADMIN)

                async def send(person, tail, data=b"%PDF example", code=200):
                    return await ask(person, "POST", tail, code=code, headers={"content-type": "application/pdf"}, content=data)

                # Only accounts that were let in, on every route.
                for method, tail in (("GET", ""), ("GET", "/map"), ("GET", f"/listings/{uuid4()}"), ("POST", f"/listings/{uuid4()}/deposit")):
                    assert (await ask(outsider, method, tail, code=403))["detail"] == "PROJECT_HALL_CLOSED"

                # The rule: a draft may be unfinished, a published one may not, and stays.
                await desk("PUT", "/rule", admin.EMPTY)
                assert (await desk("POST", "/rule/publish", code=409))["detail"] == "PROJECT_HALL_RULE_OPEN"
                await desk("PUT", "/rule", RULE)
                assert (await desk("POST", "/rule/publish"))["published"]["payDays"] == 15
                with pytest.raises(asyncpg.PostgresError):
                    await db.execute("UPDATE hall_rule SET content='{}'")

                # A draft: the statement about tenders is needed, and the project has to be complete before it is verified.
                terms = {"sought": "EPC", "brokerageFen": 100_001, "firstBps": 4000, "depositFen": 50_000, "quoteUntil": (today() + timedelta(days=9)).isoformat(), "note": "仅供内部的说明", "noTender": True}
                await ask(owner, "POST", "/listings", {**terms, "projectId": str(project), "noTender": False}, 422)
                await ask(stranger, "POST", "/listings", {**terms, "projectId": str(project)}, 404)
                assert (await ask(mate, "POST", "/listings", {**terms, "projectId": str(project)}, 403))["detail"] == "PROJECT_HALL_NOT_ALLOWED"
                made = await ask(owner, "POST", "/listings", {**terms, "projectId": str(project)})
                listing, one = made["id"], f"/listings/{made['id']}"
                assert (await ask(owner, "POST", "/listings", {**terms, "projectId": str(project)}, 409))["detail"] == "PROJECT_HALL_ALREADY"
                assert (await ask(owner, "POST", one + "/submit", code=409))["detail"] == "PROJECT_HALL_NO_PLACE"
                await db.execute("UPDATE platform_project SET region_code='320506003',longitude=120.6312,latitude=31.2645 WHERE project_id=$1", project)
                assert (await ask(owner, "POST", one + "/submit", code=409))["detail"] == "PROJECT_HALL_NO_REPORT"
                await send(owner, one + "/files?name=测算报告.pdf&kind=REPORT")
                bill = (await send(owner, one + "/files?name=电费单原件.pdf&kind=BILL", b"%PDF bill"))["files"]
                report, bill = bill[0]["id"], bill[1]["id"]
                assert (await ask(owner, "POST", one + "/submit", code=409))["detail"] == "PROJECT_HALL_NO_REPORT"   # Not released yet.
                await ask(owner, "PUT", f"{one}/files/{report}", {"released": True})
                assert (await ask(owner, "POST", one + "/submit"))["state"] == "CHECKING"
                await ask(stranger, tail=one, code=404)
                assert listing not in json.dumps(await ask(stranger))
                # Sent back with a reason, then verified.
                assert (await desk("POST", one + "/check", {"ok": False}, 422))["detail"] == "PROJECT_HALL_NOTE_NEEDED"
                await desk("POST", one + "/check", {"ok": False, "note": "请补电费单"})
                assert (await ask(owner, tail=one))["answer"] == "请补电费单"
                await ask(owner, "POST", one + "/submit")
                assert (await desk("POST", one + "/check", {"ok": True}))["state"] == "LISTED"

                # Masking: whoever has neither paid nor been invited gets nothing of these words from any route.
                async def masked(person):
                    everything = [await ask(person), await ask(person, tail="/map"), await ask(person, tail=one)]
                    text = json.dumps(everything, ensure_ascii=False)
                    assert "苏州市吴中区 工商业光伏 2.4 MW" in text and not [word for word in (*secret, str(project), "320506003", "测算报告", str(owner)) if word in text]
                    point = next(row for row in everything[1]["points"] if row["id"] == listing)
                    assert "longitude" not in point and point["regionCode"] == "320506"
                    for file in (report, bill):
                        await ask(person, tail=f"{one}/files/{file}", code=404)

                async def clear(person, all_files=False):
                    found, point = await ask(person, tail=one), next(row for row in (await ask(person, tail="/map"))["points"] if row["id"] == listing)
                    assert (found["title"], found["place"], found["longitude"], point["longitude"]) == ("三号车间", "示例路 77 号", 120.6312, 120.6312)
                    assert len(found["files"]) == (2 if all_files else 1)
                    await ask(person, tail=f"{one}/files/{report}")
                    await ask(person, tail=f"{one}/files/{bill}", code=200 if all_files else 404)
                    return found
                await masked(stranger)
                await masked(payer)
                await clear(owner, True)
                await clear(mate, True)
                staff = await desk(tail=one)
                assert staff["title"] == "三号车间" and len(staff["files"]) == 2 and not staff["changedSinceCheck"]

                # Asking for the account opens nothing; the deposit on our account does, once there is enough of it.
                assert (await ask(payer, "POST", one + "/quotes", {"amountFen": 5, "days": 5}, 403))["detail"] == "PROJECT_HALL_NO_ACCESS"
                asked = await ask(payer, "POST", one + "/deposit")
                assert asked["reference"].startswith("DT") and asked["account"]["name"] == "示例运营公司" and (await ask(stranger, tail=one))["account"] is None
                assert (await ask(owner, "POST", one + "/deposit", code=409))["detail"] == "PROJECT_HALL_OWN"
                await masked(payer)
                money = next(row for row in (await desk(tail="/money"))["listings"] if row["id"] == listing)
                access, line = money["deposits"][0]["id"], lambda fen, ref, **more: {"amountFen": fen, "day": today().isoformat(), "bankRef": ref, **more}
                await desk("POST", f"/money/{listing}/deposits", line(49_999, "A1", accessId=access))
                await masked(payer)
                assert (await desk("POST", f"/money/{listing}/deposits", line(1, "A1", accessId=access), 409))["detail"] == "PROJECT_HALL_LINE_TWICE"
                await desk("POST", f"/money/{listing}/deposits", line(1, "A2", accessId=access))
                assert (await clear(payer))["canQuote"]
                # An invitation: one code, one person.
                code = (await ask(owner, "POST", one + "/invite"))["code"]["code"]
                await ask(stranger, "POST", one + "/invite", code=403)
                assert (await ask(owner, "POST", "/accept", {"code": code}, 409))["detail"] == "PROJECT_HALL_OWN"
                await ask(guest, "POST", "/accept", {"code": code})
                await clear(guest)
                assert (await ask(stranger, "POST", "/accept", {"code": code}, 404))["detail"] == "PROJECT_HALL_CODE_UNKNOWN"
                await masked(stranger)

                # Quotes: everybody sees the own one, the owner all of them.
                await ask(payer, "POST", one + "/quotes", {"amountFen": 900_000_00, "days": 80})
                quote = (await ask(payer, "POST", one + "/quotes", {"amountFen": 880_000_00, "days": 90, "note": "含支架"}))["quotes"]
                assert [row["state"] for row in quote] == ["OPEN", "REPLACED"]
                offer = (await send(payer, f"{one}/files?name=报价.pdf&quote={quote[0]['id']}", b"%PDF offer"))["quotes"][0]["files"][0]["id"]
                await ask(guest, "POST", one + "/quotes", {"amountFen": 870_000_00, "days": 100})
                assert [row["amountFen"] for row in (await ask(guest, tail=one))["quotes"]] == [870_000_00] and "880000" not in json.dumps(await ask(guest, tail=one))
                await ask(guest, tail=f"{one}/files/{offer}", code=404)
                await ask(owner, tail=f"{one}/files/{offer}")
                assert len((await ask(owner, tail=one))["quotes"]) == 2 and (await ask(mate, tail=one))["quotes"] == [] and (await ask(mate, tail=one))["owner"]
                await ask(mate, "POST", one + "/choose", {"quoteId": quote[0]["id"]}, 403)

                # Roles: by name, by code, and only those of the rule.
                roles = {"MATERIAL": owner}
                await ask(owner, "POST", one + "/roles", {"role": "MATERIAL", "userId": str(owner)})
                assert (await ask(owner, "POST", one + "/roles", {"role": "OPERATOR", "userId": str(owner)}, 422))["detail"] == "PROJECT_HALL_ROLE_UNKNOWN"
                assert (await ask(owner, "POST", one + "/roles", {"role": "SURVEY", "userId": str(stranger)}, 404))["detail"] == "PROJECT_HALL_PERSON_UNKNOWN"
                code = (await ask(owner, "POST", one + "/roles", {"role": "SURVEY"}))["code"]["code"]
                await ask(surveyor, "POST", "/accept", {"code": code})
                # Whoever confirmed a role sees the project to work on it, and still cannot quote.
                assert (await clear(surveyor))["who"] == "ROLE"
                assert (await ask(surveyor, "POST", one + "/quotes", {"amountFen": 5, "days": 5}, 403))["detail"] == "PROJECT_HALL_NO_ACCESS"
                # Only offered: masked, with the role. Confirmed: open. Replaced: masked again.
                offered = next(role for role in (await desk("POST", one + "/roles", {"role": "FILING", "userId": str(stranger)}))["roles"] if role["role"] == "FILING")["holder"]
                await masked(stranger)
                assert [(role["role"], role["accepted"], role["bps"]) for role in (await ask(stranger, tail=one))["roles"]] == [("FILING", False, 400)]
                await ask(stranger, "PUT", f"{one}/roles/{offered}", {"step": "ACCEPT"})
                await clear(stranger)
                await desk("POST", one + "/roles", {"role": "FILING", "userId": str(guest)})
                await masked(stranger)
                assert (await ask(stranger, tail=one))["roles"] == [] and (await ask(stranger))["roles"] == []
                await desk("DELETE", f"{one}/roles/{next(role['holder'] for role in (await desk(tail=one))['roles'] if role['role'] == 'FILING')}")
                await desk("POST", one + "/roles", {"role": "REFERRER", "userId": str(guest)})
                holder = {role["role"]: role["holder"] for role in (await ask(owner, tail=one))["roles"]}
                assert holder["SURVEY"] and holder["REFERRER"] and not holder["AERIAL"] and roles
                assert not [role for role in (await ask(owner, tail=one))["roles"] if not role["mine"] and "bps" in role]

                # Another one pays a deposit and quotes, and is not chosen: masked again once the deposit is back.
                await ask(loser, "POST", one + "/deposit")
                other = next(row["id"] for row in next(row for row in (await desk(tail="/money"))["listings"] if row["id"] == listing)["deposits"] if row["id"] != access)
                await desk("POST", f"/money/{listing}/deposits", line(50_000, "A3", accessId=other))
                await ask(loser, "POST", one + "/quotes", {"amountFen": 890_000_00, "days": 70})
                await clear(loser)
                assert (await ask(owner, "POST", one + "/choose", {"quoteId": quote[0]["id"]}))["state"] == "CHOSEN"
                await desk("POST", f"/money/{listing}/deposits/back", line(50_000, "E0", accessId=other))
                await masked_after(ask, loser, one, 1)
                # Chosen: the full view stays without the deposit, until the choice is taken back.
                await desk("POST", f"/money/{listing}/deposits/back", line(50_000, "E2", accessId=access))
                assert not (await clear(payer))["canQuote"]
                assert (await ask(owner, "POST", one + "/choose", {"quoteId": None}))["state"] == "LISTED"
                await masked(payer)
                await desk("POST", f"/money/{listing}/deposits", line(50_000, "A4", accessId=access))
                await clear(payer)

                # Chosen, signed: from here on the ratios are fixed.
                assert (await ask(owner, "POST", one + "/choose", {"quoteId": quote[0]["id"]}))["state"] == "CHOSEN"
                assert (await ask(owner, "PUT", f"/api/v2/account/projects/{project}/retired", {"retiredOn": today().isoformat()}, 409, ""))["detail"] == "PROJECT_IN_HALL"
                assert (await ask(owner, "POST", f"/api/v2/account/projects/{project}/transfer", code=409, base=""))["detail"] == "PROJECT_IN_HALL"
                await ask(stranger, tail=one, code=404)   # No longer on offer.
                assert (await desk("POST", f"/money/{listing}/receipts", line(100, "B0"), 409))["detail"] == "PROJECT_HALL_STATE"
                assert (await desk("POST", one + "/sign", {"day": today().isoformat()}))["state"] == "SIGNED"
                turned = {**RULE, "roles": [{**role, "bps": 10000 if role["key"] == "OPERATOR" else 0} for role in RULE["roles"]]}
                await desk("PUT", "/rule", turned)
                await desk("POST", "/rule/publish")

                # The first receipt: 9 % for the platform would be of a small sum; this one lies in the second band (7 %).
                await desk("POST", f"/money/{listing}/receipts", line(40_000, "B1"))
                mine = next(role for role in (await ask(surveyor))["roles"] if role["listing"] == listing)
                assert (mine["bps"], mine["dueFen"], mine["heldFen"], mine["openFen"], mine["team"], mine["receivedFen"]) == (900, 3348, 3348, 0, "示例勘察队", 40_000)
                assert mine["payBy"] == (today() + timedelta(days=15)).isoformat()
                money = next(row for row in (await desk(tail="/money"))["listings"] if row["id"] == listing)
                assert (money["receivedFen"], money["feeFen"], sum(role["dueFen"] for role in money["roles"])) == (40_000, 2_800, 37_200)
                ours = next(role for role in money["roles"] if role["us"])
                assert ours["dueFen"] == 37_200 - 3348 - 37_200 * 500 // 10000 - 37_200 * 600 // 10000   # Everything that nobody holds.
                # The payer sees what came in, but no share; the owner no share of another.
                paid_view = await ask(payer, tail=one)
                assert paid_view["money"]["receivedFen"] == 40_000 and paid_view["roles"] == [] and "feeFen" not in paid_view

                # Held until the work is confirmed, and nobody confirms the own work.
                payouts = f"/money/{listing}/payouts"
                assert (await desk("POST", payouts, line(3348, "C1", holderId=holder["SURVEY"]), 409))["detail"] == "PROJECT_HALL_SHARE_HELD"
                assert (await ask(owner, "PUT", f"{one}/roles/{holder['SURVEY']}", {"step": "CHECK"}, 409))["detail"] == "PROJECT_HALL_WORK_OPEN"
                assert (await ask(owner, "PUT", f"{one}/roles/{holder['SURVEY']}", {"step": "DONE"}, 403))["detail"] == "PROJECT_HALL_NOT_ALLOWED"
                await ask(surveyor, "PUT", f"{one}/roles/{holder['SURVEY']}", {"step": "DONE"})
                await ask(surveyor, "PUT", f"{one}/roles/{holder['SURVEY']}", {"step": "CHECK"}, 403)
                await ask(owner, "PUT", f"{one}/roles/{holder['SURVEY']}", {"step": "CHECK"})
                await ask(owner, "PUT", f"{one}/roles/{holder['MATERIAL']}", {"step": "DONE"})
                assert (await ask(owner, "PUT", f"{one}/roles/{holder['MATERIAL']}", {"step": "CHECK"}, 403))["detail"] == "PROJECT_HALL_NOT_ALLOWED"
                await desk("PUT", f"{one}/roles/{holder['MATERIAL']}", {"step": "CHECK"})
                assert (await desk("POST", payouts, line(3349, "C1", holderId=holder["SURVEY"]), 409))["detail"] == "PROJECT_HALL_TOO_MUCH"
                await desk("POST", payouts, line(3348, "C1", holderId=holder["SURVEY"]))
                mine = next(role for role in (await ask(surveyor))["roles"] if role["listing"] == listing)
                assert (mine["paidFen"], mine["openFen"], mine["payBy"], mine["paidOn"]) == (3348, 0, None, today().isoformat())

                # Another person takes over a role: what was due and not paid goes along. With a payout it stays.
                assert (await desk("DELETE", f"{one}/roles/{holder['SURVEY']}", code=409))["detail"] == "PROJECT_HALL_SHARE_PAID"
                assert (await ask(owner, "DELETE", f"{one}/roles/{holder['REFERRER']}", code=409))["detail"] == "PROJECT_HALL_SHARES_BOOKED"
                changed = await desk("POST", one + "/roles", {"role": "REFERRER", "userId": str(stranger)})
                referrer = next(role for role in changed["roles"] if role["role"] == "REFERRER")
                assert (referrer["person"], referrer["dueFen"], referrer["accepted"]) == ("大厅测试3", 2232, False)
                gone = await desk("DELETE", f"{one}/roles/{referrer['holder']}")
                assert next(role for role in gone["roles"] if role["us"])["dueFen"] == ours["dueFen"] + 2232 and sum(role["dueFen"] for role in gone["roles"]) == 37_200

                # A wrong receipt takes its fee and its shares back, unless one of them was paid.
                lines = next(row for row in (await desk(tail="/money"))["listings"] if row["id"] == listing)["lines"]
                first = next(row["id"] for row in lines if row["kind"] == "BROKERAGE_IN")
                assert (await desk("POST", f"/money/{listing}/lines/{first}/back", {"note": "录错"}, 409))["detail"] == "PROJECT_HALL_SHARE_PAID"
                payout = next(row["id"] for row in lines if row["kind"] == "SHARE_PAID")
                await desk("POST", f"/money/{listing}/lines/{payout}/back", {"note": "录错"})
                back = next(row for row in (await desk("POST", f"/money/{listing}/lines/{first}/back", {"note": "录错"}))["listings"] if row["id"] == listing)
                assert (back["receivedFen"], back["feeFen"], sum(role["dueFen"] for role in back["roles"])) == (0, 0, 0)
                assert (await desk("POST", f"/money/{listing}/lines/{first}/back", {"note": "录错"}, 409))["detail"] == "PROJECT_HALL_LINE_BACK"
                await desk("POST", f"/money/{listing}/receipts", line(40_000, "B1"))
                with pytest.raises(asyncpg.PostgresError):
                    other = await asyncpg.connect(runtime)
                    try:
                        await other.execute("UPDATE hall_money SET amount_fen=1")
                    finally:
                        await other.close()

                # 并网验收 is the ground for the end; it comes from 工程记录 and is not typed here.
                assert (await desk("POST", one + "/complete", code=409))["detail"] == "PROJECT_HALL_NO_GRID"
                step = await db.fetchval("INSERT INTO build_step(project_id,position,name,mark) VALUES($1,1,'并网验收','GRID') RETURNING step_id", project)
                await ask(owner, "PUT", f"/api/v2/account/projects/{project}/build/steps/{step}", {"state": "DONE", "confirmed": True}, base="")
                assert (await ask(surveyor))["roles"][0]["gridOn"] == today().isoformat() and (await desk(tail=one))["money"]["receivedFen"] == 40_000   # Shown, nothing booked by it.
                assert (await desk("POST", one + "/complete"))["state"] == "COMPLETED"
                assert (await desk("POST", f"/money/{listing}/receipts", line(60_002, "B2"), 409))["detail"] == "PROJECT_HALL_TOO_MUCH"
                await desk("POST", f"/money/{listing}/receipts", line(60_001, "B2"))
                assert (await desk("POST", one + "/end", code=409))["detail"] == "PROJECT_HALL_NOT_SETTLED"
                await desk("POST", one + "/operator")
                money = next(row for row in (await desk(tail="/money"))["listings"] if row["id"] == listing)
                assert money["feeFen"] == 7_000 and sum(role["dueFen"] for role in money["roles"]) == 93_001
                for number, role in enumerate(money["roles"]):
                    if role["openFen"]:
                        await desk("POST", payouts, line(role["openFen"], f"D{number}", holderId=None if role["us"] else role["holder"]))
                assert (await desk("POST", f"/money/{listing}/deposits/back", line(50_001, "E1", accessId=access), 409))["detail"] == "PROJECT_HALL_TOO_MUCH"
                await desk("POST", f"/money/{listing}/deposits/back", line(50_000, "E1", accessId=access))
                # The chosen party keeps the full view when the deposit is back and after the end; the other one does not get it back.
                await clear(payer)
                assert (await desk("POST", one + "/end"))["state"] == "ENDED"
                ended = await clear(payer)
                assert ended["owner"] == "大厅测试0" and ended["chosen"] and not ended["canQuote"] and len(ended["quotes"]) == 2
                await masked_after(ask, loser, one, 1)
                await ask(owner, "PUT", f"/api/v2/account/projects/{project}/retired", {"retiredOn": today().isoformat()}, base="")

                # The invented listings: marked, in several states, and gone with one button.
                assert (await desk("POST", "/samples"))["samples"] == 5
                assert (await desk("POST", "/samples", code=409))["detail"] == "PROJECT_HALL_SAMPLES_THERE"
                shown = [row for row in (await ask(stranger))["listings"] if row["sample"]]
                assert {row["state"] for row in shown} == {"LISTED", "SIGNED", "COMPLETED", "CHECKING"} and not [row for row in shown if row["clear"]] and "示例食品厂" not in json.dumps(shown, ensure_ascii=False)
                for row in (await desk(tail="/listings"))["listings"]:
                    if row["sample"]:
                        await desk(tail=f"/listings/{row['id']}")
                assert not [row for row in (await ask(owner, base=projects.PATH))["projects"] if row["name"].startswith("示例")]
                assert (await desk("DELETE", "/samples"))["samples"] == 0 and (await desk(tail=one))["state"] == "ENDED"

                # The files fill the room of the owner, share their content with 工程记录 and are cleared in the same round.
                assert await db.fetchval("SELECT build_space_used($1)", owner) == len(b"%PDF example") + len(b"%PDF bill")
                await db.execute("UPDATE hall_file SET keep_until=now()-interval '1 day' WHERE file_id=$1", bill)
                await db.execute("INSERT INTO build_file(step_id,kind,name,mime,bytes,sha256,place) SELECT $1,'FILE',name,mime,bytes,sha256,place FROM hall_file WHERE file_id=$2", step, bill)
                await clearing.clear(runtime)
                kept = await db.fetchrow("SELECT * FROM hall_file WHERE file_id=$1", bill)
                assert kept["content_gone_at"] and await storage.fetch(kept["place"], kept["sha256"]) == b"%PDF bill"
                await ask(owner, tail=f"{one}/files/{bill}", code=410)

                # A grant that ended closes everything at once.
                await store.take(payer)
                await ask(payer, tail=one, code=403)
        finally:
            await db.execute("DELETE FROM hall_listing")
            await db.execute("DELETE FROM project_hall_grant WHERE user_id=ANY($1::uuid[])", everybody)
            await db.close()

    async def masked_after(ask, person, one, quotes):
        """Not chosen and the deposit went back: the real name goes too, the own quote stays."""
        found = await ask(person, tail=one)
        assert not found["clear"] and not [word for word in secret if word in json.dumps(found, ensure_ascii=False)] and len(found["quotes"]) == quotes
        assert "三号车间" not in json.dumps([await ask(person), await ask(person, tail="/map")], ensure_ascii=False)
    asyncio.run(run())
