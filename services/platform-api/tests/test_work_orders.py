import asyncio
import os
from uuid import UUID, uuid4

from fastapi import FastAPI
import httpx
import pytest

from yhcpower_platform.admin_staff.policy import Person
from yhcpower_platform.build_records import clearing, routes as build, storage
from yhcpower_platform.projects import routes as projects

PG = os.environ.get("YHC_TEAMS_PG")


class Accounts:
    async def authenticate(self, request):
        value = request.headers.get("authorization")
        return {"userId": value} if value else None


@pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")
def test_postgres_a_work_order_is_written_down_done_and_confirmed(monkeypatch, tmp_path):
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    monkeypatch.setenv(storage.FOLDER, str(tmp_path))
    monkeypatch.setattr(storage.ObjectStorage, "configured", classmethod(lambda cls: None))
    monkeypatch.setattr(build, "person_of", lambda request: Person("1", "负责人", owner=True))
    boss, worker, helper, stranger = people = [uuid4() for _ in range(4)]

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        for number, person in enumerate(people):
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,$3,'x','ACTIVE')", person, f"o{person.hex[:20]}", f"工单测试{number}")
        team = await db.fetchval("INSERT INTO team(name,owner_user_id) VALUES('工单测试队',$1) RETURNING team_id", boss)
        await db.execute("INSERT INTO team_member(user_id,team_id,role) VALUES($1,$4,'OWNER'),($2,$4,'MEMBER'),($3,$4,'MEMBER')", boss, worker, helper, team)
        project, other = [await db.fetchval("INSERT INTO platform_project(project_code,name,kind,owner_user_id,team_id) VALUES($1,$2,'CI',$3,$4) RETURNING project_id",
                                            f"YP{uuid4().int % 10**8:08d}", name, boss, team) for name in ("一号厂房", "二号厂房")]
        await db.execute("INSERT INTO project_stage(project_id,stage) VALUES($1,'BUILD')", project)
        app = FastAPI()
        app.include_router(build.create_build_router(runtime, Accounts()))
        app.include_router(build.create_build_admin_router(runtime))
        app.include_router(projects.create_project_router(runtime, Accounts()))

        async def holds(request, code):
            return UUID(code)
        app.include_router(build.create_build_mini_router(runtime, holds))
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
                def by(person, **more):
                    return {"Authorization": str(person), **more}
                base, record = f"{build.PROJECTS}/{project}/orders", f"{build.PROJECTS}/{project}/build"
                templates = {row["name"]: row for row in (await web.get(build.TEMPLATES, headers=by(worker))).json()["templates"]}
                clean, roof = templates["组件清洗"], templates["工商业光伏"]
                assert clean["use"] == "ORDER" and roof["use"] == "BUILD" and {"例行巡检", "故障维修"} <= set(templates)
                body = {"templateId": clean["id"], "kind": "CLEAN", "title": "春季清洗", "plannedOn": "2025-04-01", "assignedTo": str(helper)}
                # The project of somebody else is unknown; a template of the other use, and a person from outside, are refused.
                assert (await web.get(base)).status_code == 401
                assert (await web.get(base, headers=by(stranger))).json()["detail"] == "PROJECT_UNKNOWN"
                assert (await web.post(base, headers=by(stranger), json=body)).json()["detail"] == "PROJECT_UNKNOWN"
                assert (await web.post(base, headers=by(worker), json={**body, "templateId": roof["id"]})).json()["detail"] == "BUILD_TEMPLATE_UNKNOWN"
                assert (await web.post(record, headers=by(boss), json={"templateId": clean["id"]})).json()["detail"] == "BUILD_TEMPLATE_UNKNOWN"
                assert (await web.post(base, headers=by(worker), json={**body, "assignedTo": str(stranger)})).json()["detail"] == "BUILD_ORDER_PERSON"
                assert (await web.get(base, headers=by(worker))).json()["orders"] == []
                # A member writes one down; the running stage opens by itself.
                listed = (await web.post(base, headers=by(worker), json=body)).json()
                assert [row["name"] for row in listed["people"]] == ["工单测试0", "工单测试1", "工单测试2"]
                (order,) = listed["orders"]
                assert (order["title"], order["plannedOn"], order["person"], order["by"], order["state"], order["steps"], order["done"], order["mine"]) == ("春季清洗", "2025-04-01", "工单测试2", "工单测试1", "TODO", 2, 0, False)
                assert {row["stage"] for row in await db.fetch("SELECT stage FROM project_stage WHERE project_id=$1", project)} == {"BUILD", "RUN"}
                assert {row["id"]: row["openOrders"] for row in (await web.get(projects.PATH, headers=by(boss))).json()["projects"]} == {str(project): 1, str(other): 0}
                # Who wrote it and who answers for the project change it, nobody else.
                change = {"kind": "CLEAN", "title": "春季清洗（东侧）", "plannedOn": None, "assignedTo": str(helper)}
                assert (await web.put(f"{base}/{order['id']}", headers=by(helper), json=change)).json()["detail"] == "BUILD_NOT_ALLOWED"
                assert (await web.put(f"{base}/{order['id']}", headers=by(worker), json=change)).json()["orders"][0]["title"] == "春季清洗（东侧）"
                assert (await web.put(f"{base}/{uuid4()}", headers=by(boss), json=change)).json()["detail"] == "BUILD_ORDER_UNKNOWN"
                assert (await web.get(f"{build.PROJECTS}/{other}/orders/{order['id']}", headers=by(boss))).json()["detail"] == "BUILD_ORDER_UNKNOWN"
                # The 工程记录 begins as ever, with places of its own, and neither shows the steps of the other.
                started = (await web.post(record, headers=by(boss), json={"templateId": roof["id"]})).json()
                assert started["order"] is None and len(started["steps"]) == 10
                opened = (await web.get(f"{base}/{order['id']}", headers=by(helper))).json()
                assert [row["name"] for row in opened["steps"]] == ["清洗前", "清洗后"] and opened["order"]["title"] == "春季清洗（东侧）" and opened["order"]["mine"]
                extra = (await web.post(record + "/steps", headers=by(boss), json={"name": "围栏", "after": 0})).json()
                assert [row["position"] for row in extra["steps"]] == list(range(1, 12))
                assert [row["position"] for row in (await web.get(f"{base}/{order['id']}", headers=by(helper))).json()["steps"]] == [1, 2]
                # Photos and answers go the way of every step; the answer is the order again.
                first, second = (row["id"] for row in opened["steps"])
                sent = await web.post(f"{record}/steps/{first}/files", headers=by(helper, **{"Content-Type": "image/jpeg"}), content=b"\xff\xd8\xff before", params={"name": "前.jpg"})
                assert sent.json()["order"]["state"] == "DOING" and sent.json()["usedBytes"] == 10 and sent.json()["steps"][0]["files"][0]["onServer"]
                assert (await web.get(record, headers=by(boss))).json()["usedBytes"] == 10   # One room for both.
                # The limits and the clearing are those of 工程记录.
                await db.execute("UPDATE build_file SET keep_until=now()-interval '1 second' WHERE step_id=$1", UUID(first))
                assert await clearing.clear(runtime) == 1
                seen = (await web.get(f"{base}/{order['id']}", headers=by(helper))).json()
                assert seen["steps"][0]["files"][0]["onServer"] is False and seen["usedBytes"] == 0
                big = await web.post(f"{record}/steps/{first}/files", headers=by(helper, **{"Content-Type": "image/jpeg"}), content=b"0" * (seen["mostFileBytes"] + 1), params={"name": "大.jpg"})
                assert big.json()["detail"] == "BUILD_FILE_TOO_LARGE"
                # Seen from the phone: only what is not done, those given to this person first.
                await web.post(base, headers=by(boss), json={"templateId": templates["例行巡检"]["id"], "kind": "INSPECT", "title": "月度巡检", "plannedOn": "2025-01-01"})

                async def phone(person):
                    ticket = (await web.post(build.MINI, json={"code": str(person)})).json()["ticket"]
                    return {"X-Mini-Ticket": ticket}, (await web.get(build.MINI, headers={"X-Mini-Ticket": ticket})).json()
                ticket, mine = await phone(helper)
                assert [(row["title"], row["mine"], row["projectName"], row["state"]) for row in mine["orders"]] == [("春季清洗（东侧）", True, "一号厂房", "DOING"), ("月度巡检", False, "一号厂房", "TODO")]
                assert [(row["name"], row["steps"]) for row in mine["projects"]] == [("一号厂房", 11)] and (await phone(stranger))[1] == {"projects": [], "orders": []}
                done = {"answers": {"处理人": "小王"}, "note": "", "state": "DONE"}
                assert (await web.get(f"{build.MINI}/{project}/orders/{order['id']}", headers=ticket)).json()["order"]["id"] == order["id"]
                await web.put(f"{build.MINI}/{project}/build/steps/{first}", headers=ticket, json=done)
                assert (await web.put(f"{build.MINI}/{project}/build/steps/{second}", headers=ticket, json=done)).json()["order"]["state"] == "DONE"
                assert [row["title"] for row in (await phone(helper))[1]["orders"]] == ["月度巡检"]
                # Confirmed by who answers for the project, step by step; then it is closed.
                assert (await web.put(f"{record}/steps/{first}", headers=by(helper), json={**done, "confirmed": True})).json()["detail"] == "BUILD_NOT_ALLOWED"
                await web.put(f"{record}/steps/{first}", headers=by(boss), json={**done, "confirmed": True})
                assert (await web.put(f"{record}/steps/{second}", headers=by(boss), json={**done, "confirmed": True})).json()["order"]["state"] == "CONFIRMED"
                assert (await web.put(f"{record}/steps/{second}", headers=by(helper), json={**done, "note": "改"})).json()["detail"] == "BUILD_STEP_CONFIRMED"
                listed = (await web.get(base, headers=by(worker))).json()["orders"]
                assert [(row["title"], row["state"]) for row in listed] == [("月度巡检", "TODO"), ("春季清洗（东侧）", "CONFIRMED")]
                # Whoever has the order leaves the team: it stays, and its title may still be changed.
                await db.execute("DELETE FROM team_member WHERE user_id=$1", helper)
                assert (await web.get(base, headers=by(helper))).json()["detail"] == "PROJECT_UNKNOWN"
                assert (await web.put(f"{base}/{order['id']}", headers=by(boss), json={**change, "title": "清洗"})).json()["detail"] == "BUILD_ORDER_CONFIRMED"
                await web.put(f"{record}/steps/{second}", headers=by(boss), json={**done, "confirmed": False})
                assert (await web.put(f"{base}/{order['id']}", headers=by(boss), json={**change, "title": "清洗"})).status_code == 200
                # A team keeps its own templates for orders too.
                own = {"name": "我们的巡检", "kind": "MIXED", "use": "ORDER", "steps": [{"name": "巡检"}]}
                kept = {row["name"]: row["use"] for row in (await web.post(build.TEMPLATES, headers=by(boss), json=own)).json()["templates"]}
                assert kept["我们的巡检"] == "ORDER" and {row["use"] for row in (await web.get(build.ADMIN)).json()["templates"]} == {"BUILD", "ORDER"}
        finally:
            await db.execute("DELETE FROM platform_project WHERE owner_user_id=$1", boss)
            await db.execute("DELETE FROM team WHERE team_id=$1", team)
            await db.execute("DELETE FROM product_user_account WHERE user_id=ANY($1)", people)
            await db.close()
    asyncio.run(run())
