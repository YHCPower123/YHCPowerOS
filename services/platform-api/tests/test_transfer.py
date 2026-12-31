import asyncio
import os
from uuid import UUID, uuid4

from fastapi import FastAPI
import httpx
import pytest

from yhcpower_platform.build_records import routes as build, storage
from yhcpower_platform.projects import routes as projects
from yhcpower_platform.upkeep import routes as upkeep

PG = os.environ.get("YHC_TEAMS_PG")
MB = 1024 ** 2


class Accounts:
    async def authenticate(self, request):
        value = request.headers.get("authorization")
        return {"userId": value} if value else None


@pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")
def test_postgres_a_project_is_given_away_and_taken_out_of_service(monkeypatch, tmp_path):
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    monkeypatch.setenv(storage.FOLDER, str(tmp_path))
    monkeypatch.setattr(storage.ObjectStorage, "configured", classmethod(lambda cls: None))
    owner, chief, buyer, stranger = people = [uuid4() for _ in range(4)]

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        for number, person in enumerate(people):
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,$3,'x','ACTIVE')", person, f"z{person.hex[:20]}", f"转让测试{number}")
            await db.execute("INSERT INTO product_mini_member(user_id,open_id) VALUES($1,$2)", person, f"open-{person.hex}")
        team = await db.fetchval("INSERT INTO team(name,owner_user_id) VALUES('转让测试队',$1) RETURNING team_id", chief)
        await db.execute("INSERT INTO team_member(user_id,team_id,role) VALUES($1,$3,'OWNER'),($2,$3,'MEMBER')", chief, owner, team)
        project = await db.fetchval("INSERT INTO platform_project(project_code,name,kind,place,owner_user_id,team_id) VALUES($1,'四号厂房','CI','示例路 4 号',$2,$3) RETURNING project_id", f"YP{uuid4().int % 10**8:08d}", owner, team)
        app = FastAPI()
        for make in (build.create_build_router, upkeep.create_upkeep_router, projects.create_project_router):
            app.include_router(make(runtime, Accounts()))
        one = f"{projects.PATH}/{project}"
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
                async def ask(person, method, path=projects.PATH, body=None, **more):
                    answer = await web.request(method, path, json=body, headers={"Authorization": str(person), **more.pop("headers", {})}, **more)
                    return answer.json() if answer.status_code == 200 else answer.json()["detail"]
                template = next(row for row in (await ask(owner, "GET", build.TEMPLATES))["templates"] if row["name"] == "组件清洗")
                order = {"templateId": template["id"], "kind": "CLEAN", "title": "清洗"}
                (work,) = (await ask(chief, "POST", one + "/orders", order))["orders"]
                step = (await ask(owner, "GET", f"{one}/orders/{work['id']}"))["steps"][0]["id"]
                await ask(owner, "POST", one + "/upkeep/devices", {"kind": "OTHER", "name": "配电箱"})
                send = lambda person, data=b"\xff\xd8\xff": web.post(f"{one}/build/steps/{step}/files", content=data, params={"name": "a.jpg"}, headers={"Authorization": str(person), "Content-Type": "image/jpeg"})
                assert (await send(owner)).status_code == 200
                # Only the owner gives a project away; whoever leads the team does not.
                assert await ask(chief, "POST", one + "/transfer") == await ask(stranger, "POST", one + "/transfer") == "PROJECT_UNKNOWN"
                first = (await ask(owner, "POST", one + "/transfer"))["offer"]["code"]
                look, accept = projects.PATH + "/transfer/look", projects.PATH + "/transfer/accept"
                found = await ask(buyer, "POST", look, {"code": f" {first[:5].lower()}-{first[5:]} "})
                assert found["found"] == {"name": "四号厂房", "place": "示例路 4 号", "kind": "CI"} and found["projects"] == []
                assert await ask(owner, "POST", accept, {"code": first}) == "PROJECT_TRANSFER_SELF"
                listed = (await ask(owner, "GET"))["projects"][0]
                assert listed["transferUntil"] and first not in str(listed) and (await ask(chief, "GET"))["projects"][0]["transferUntil"] is None
                assert first not in str([dict(row) for row in await db.fetch("SELECT * FROM project_transfer")])
                # A new code ends the one before; so do taking it back and a week.
                second = (await ask(owner, "POST", one + "/transfer"))["offer"]["code"]
                assert await ask(buyer, "POST", look, {"code": first}) == "PROJECT_TRANSFER_UNKNOWN"
                assert (await ask(owner, "DELETE", one + "/transfer"))["projects"][0]["transferUntil"] is None
                assert await ask(buyer, "POST", accept, {"code": second}) == "PROJECT_TRANSFER_UNKNOWN"
                third = (await ask(owner, "POST", one + "/transfer"))["offer"]["code"]
                await db.execute("UPDATE project_transfer SET expires_at=now() WHERE project_id=$1", project)
                assert await ask(buyer, "POST", accept, {"code": third}) == "PROJECT_TRANSFER_UNKNOWN"
                # The project went to somebody else meanwhile, as when its owner leaves the team: the code of the one before is worth nothing.
                fourth = (await ask(owner, "POST", one + "/transfer"))["offer"]["code"]
                await db.execute("UPDATE platform_project SET owner_user_id=$2 WHERE project_id=$1", project, chief)
                assert await ask(buyer, "POST", accept, {"code": fourth}) == "PROJECT_TRANSFER_UNKNOWN" and (await ask(chief, "GET"))["projects"][0]["transferUntil"] is None
                await db.execute("UPDATE platform_project SET owner_user_id=$2 WHERE project_id=$1", project, owner)
                # Not enough room (a registered account has 100 MB): refused, and everything stays as it was.
                await db.executemany("INSERT INTO build_file(step_id,kind,name,mime,bytes,sha256,place,uploaded_by) VALUES($1,'FILE','x.pdf','application/pdf',$2,$3,'DISK',$4)",
                                     [(work_step, 20 * MB, uuid4().hex * 2, owner) for work_step in [UUID(step)] * 6])
                code = (await ask(owner, "POST", one + "/transfer"))["offer"]["code"]
                assert await ask(buyer, "POST", accept, {"code": code}) == "PROJECT_TRANSFER_NO_ROOM"
                assert await db.fetchval("SELECT owner_user_id FROM platform_project WHERE project_id=$1", project) == owner
                await db.execute("DELETE FROM build_file WHERE step_id=$1 AND bytes>1000", UUID(step))
                # Accepted: everything goes along, the old owner and the team see it no more, both see the line of the log, the code is used up.
                got = await ask(buyer, "POST", accept, {"code": code})
                assert [(row["name"], row["mine"], row["shared"], row["openOrders"]) for row in got["projects"]] == [("四号厂房", True, False, 1)]
                line = lambda answer: [(row["project"], row["from"], row["to"], row["given"]) for row in answer["transfers"]]
                assert line(got) == [("四号厂房", "转让测试0", "转让测试2", False)] and line(await ask(owner, "GET")) == [("四号厂房", "转让测试0", "转让测试2", True)]
                assert line(await ask(chief, "GET")) == line(await ask(stranger, "GET")) == []
                assert await ask(owner, "GET", one + "/orders") == await ask(chief, "GET", one + "/upkeep") == "PROJECT_UNKNOWN"
                kept = await ask(buyer, "GET", f"{one}/orders/{work['id']}")
                assert kept["steps"][0]["files"][0]["name"] == "a.jpg" and (kept["usedBytes"], kept["ownRoom"]) == (3, True)
                assert (await ask(buyer, "GET", one + "/upkeep"))["devices"][0]["name"] == "配电箱"
                assert await ask(stranger, "POST", accept, {"code": code}) == "PROJECT_TRANSFER_UNKNOWN"
                # Out of service: read only, no reminders, and an offer ends. Only the owner decides it.
                await ask(buyer, "POST", one + "/upkeep/dates", {"kind": "OTHER", "title": "年检", "dueOn": "2030-01-02", "daysBefore": 0})
                due = await db.fetchval("SELECT due_id FROM project_due_date WHERE project_id=$1", project)
                code = (await ask(buyer, "POST", one + "/transfer"))["offer"]["code"]
                closing = {"retiredOn": "2029-12-31", "reason": "租期结束"}
                assert await ask(owner, "PUT", one + "/retired", closing) == "PROJECT_UNKNOWN"
                (row,) = (await ask(buyer, "PUT", one + "/retired", closing))["projects"]
                assert (row["retiredOn"], row["retiredReason"], row["canChange"], row["mine"], row["transferUntil"]) == ("2029-12-31", "租期结束", False, True, None)
                assert await ask(stranger, "POST", accept, {"code": code}) == "PROJECT_TRANSFER_UNKNOWN"
                body = {"name": "x", "kind": "CI"}
                state = {"answers": {}, "note": "", "state": "DONE"}
                file = kept["steps"][0]["files"][0]["id"]
                for method, path, sent in (("PUT", one, body), ("POST", one + "/stages", {"stage": "PLAN"}), ("POST", one + "/transfer", None), ("POST", one + "/orders", order),
                                           ("PUT", f"{one}/orders/{work['id']}", {"kind": "CLEAN", "title": "x"}), ("PUT", f"{one}/build/steps/{step}", state), ("DELETE", f"{one}/build/files/{file}", None),
                                           ("POST", one + "/build", {"templateId": template["id"]}), ("POST", one + "/upkeep/devices", {"kind": "OTHER", "name": "x"}),
                                           ("POST", one + "/upkeep/dates", {"kind": "OTHER", "title": "x", "dueOn": "2030-01-01"}), ("DELETE", f"{one}/upkeep/dates/{due}", None), ("PUT", f"{one}/upkeep/dates/{due}/handled", {"handled": True})):
                    assert await ask(buyer, method, path, sent) == "PROJECT_RETIRED", path
                assert (await send(buyer)).json()["detail"] == "PROJECT_RETIRED"
                seen = await ask(buyer, "GET", f"{one}/orders/{work['id']}")
                assert seen["retired"] and not seen["canConfirm"] and seen["steps"][0]["files"] and (await web.get(f"{one}/build/files/{file}", headers={"Authorization": str(buyer)})).content == b"\xff\xd8\xff"
                assert not (await ask(buyer, "GET", one + "/orders"))["orders"][0]["canChange"] and not (await ask(buyer, "GET", one + "/upkeep"))["dates"][0]["canChange"]
                remind = lambda: db.execute("SELECT public.project_due_remind('2030-01-02 12:00+08')")
                told = lambda: db.fetchval("SELECT count(*) FROM user_message WHERE user_id=$1", buyer)
                await db.execute("UPDATE project_due_job SET last_day='2000-01-01'")
                await remind()
                assert await told() == 0
                (row,) = (await ask(buyer, "DELETE", one + "/retired"))["projects"]
                assert row["retiredOn"] is None and row["canChange"]
                await db.execute("UPDATE project_due_job SET last_day='2000-01-01'")
                await remind()
                assert await told() == 1 and (await send(buyer)).status_code == 200
        finally:
            await db.execute("DELETE FROM user_message WHERE user_id=ANY($1)", people)
            await db.execute("DELETE FROM platform_project WHERE owner_user_id=ANY($1)", people)
            await db.execute("DELETE FROM team WHERE team_id=$1", team)
            await db.execute("DELETE FROM product_mini_member WHERE user_id=ANY($1)", people)
            await db.execute("DELETE FROM product_user_account WHERE user_id=ANY($1)", people)
            await db.close()
    asyncio.run(run())
