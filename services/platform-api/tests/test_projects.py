"""One record per project for its whole life: begun at any stage, other stages opened afterwards, shared with the team."""
import asyncio
import os
from types import SimpleNamespace
from uuid import uuid4

from fastapi import FastAPI
import httpx
import pytest

from yhcpower_platform.identity_oem.account_routes import is_account_consumer_request
from yhcpower_platform.projects import routes as projects
from yhcpower_platform.teams import routes as teams

PG = os.environ.get("YHC_TEAMS_PG") or os.environ.get("YHC_SETTLEMENT_PG")   # owner role, all migrations


def test_a_stage_opened_after_a_later_one_is_marked():
    assert not projects.is_late("RUN", []) and not projects.is_late("BUILD", ["PLAN"]) and not projects.is_late("ASSET", ["PLAN", "RUN"])
    assert projects.is_late("PLAN", ["RUN"]) and projects.is_late("BUILD", ["PLAN", "ASSET"])


def test_the_apps_reach_exactly_the_team_and_project_calls():
    def asks(method, path):
        return is_account_consumer_request(SimpleNamespace(method=method, url=SimpleNamespace(path=path)))
    key = "00000000-0000-4000-8000-000000000001"
    assert all(asks(*pair) for pair in (("GET", "/api/v2/team"), ("POST", "/api/v2/team/join"), ("DELETE", f"/api/v2/team/members/{key}"), ("DELETE", f"/api/v2/team/invites/{key}"),
                                        ("GET", "/api/v2/account/projects"), ("PUT", f"/api/v2/account/projects/{key}"), ("POST", f"/api/v2/account/projects/{key}/stages"), ("PUT", f"/api/v2/account/projects/{key}/retired"), ("DELETE", f"/api/v2/account/projects/{key}/retired"),
                                        ("POST", f"/api/v2/account/projects/{key}/transfer"), ("DELETE", f"/api/v2/account/projects/{key}/transfer"), ("POST", "/api/v2/account/projects/transfer/look"), ("POST", "/api/v2/account/projects/transfer/accept")))
    assert not any(asks(*pair) for pair in (("GET", "/api/v2/admin/teams"), ("PUT", "/api/v2/team/join"), ("DELETE", "/api/v2/account/projects"), ("DELETE", f"/api/v2/account/projects/{key}")))


class Accounts:
    async def authenticate(self, request):
        return {"userId": request.headers["authorization"]}


@pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")
def test_postgres_a_project_begins_anywhere_and_grows(monkeypatch):
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    boss, member, stranger = people = [uuid4() for _ in range(3)]

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        for number, person in enumerate(people):
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,$3,'x','ACTIVE')", person, f"p{person.hex[:20]}", f"项目测试{number}")
        team = await db.fetchval("INSERT INTO team(name,owner_user_id) VALUES('项目测试队',$1) RETURNING team_id", boss)
        await db.execute("INSERT INTO team_member(user_id,team_id,role) VALUES($1,$3,'OWNER'),($2,$3,'MEMBER')", boss, member, team)
        app = FastAPI()
        app.include_router(projects.create_project_router(runtime, Accounts()))
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
                def by(person):
                    return {"Authorization": str(person)}
                assert (await web.get(projects.PATH)).status_code == 401
                assert (await web.get(projects.PATH, headers=by(stranger))).json() == {"transfers": [], "dues": [], "team": None, "stages": ["PLAN", "BUILD", "RUN", "ASSET"], "projects": []}
                # A station that already runs: begun at the running stage, with its spot on the map.
                station = {"name": "一号厂房屋顶", "kind": "CI", "stage": "RUN", "place": "某市某区", "regionCode": "440305", "longitude": "113.930000", "latitude": "22.530000", "pvKw": "800"}
                made = (await web.post(projects.PATH, headers=by(member), json=station)).json()["projects"][0]
                assert made["code"].startswith("YP") and made["mine"] and not made["shared"] and (made["longitude"], made["latitude"], made["pvKw"]) == (113.93, 22.53, 800.0)
                assert [(row["stage"], row["late"]) for row in made["stages"]] == [("RUN", False)]
                # The planning stage is added afterwards and says so; the asset stage follows in order. A stage opens once.
                stages = f"{projects.PATH}/{made['id']}/stages"
                await web.post(stages, headers=by(member), json={"stage": "PLAN"})
                grown = (await web.post(stages, headers=by(member), json={"stage": "ASSET"})).json()["projects"][0]
                assert [(row["stage"], row["late"]) for row in grown["stages"]] == [("PLAN", True), ("RUN", False), ("ASSET", False)]
                assert (await web.post(stages, headers=by(member), json={"stage": "RUN"})).json()["detail"] == "PROJECT_STAGE_OPEN"
                # Nobody else sees or changes it, also not the team, until its owner shares it.
                assert (await web.get(projects.PATH, headers=by(boss))).json()["projects"] == []
                assert (await web.post(stages, headers=by(boss), json={"stage": "BUILD"})).json()["detail"] == "PROJECT_UNKNOWN"
                assert (await web.post(projects.PATH, headers=by(stranger), json={**station, "shared": True})).json()["detail"] == "PROJECT_NO_TEAM"
                change = {key: value for key, value in station.items() if key != "stage"}
                await web.put(f"{projects.PATH}/{made['id']}", headers=by(member), json={**change, "name": "一号厂房屋顶光伏", "shared": True})
                seen = (await web.get(projects.PATH, headers=by(boss))).json()
                assert seen["team"]["name"] == "项目测试队" and [(row["name"], row["shared"], row["mine"], row["canChange"]) for row in seen["projects"]] == [("一号厂房屋顶光伏", True, False, True)]
                # Who manages the team may change it but not take it out of the team; a spot is two numbers or none.
                await web.put(f"{projects.PATH}/{made['id']}", headers=by(boss), json={**change, "shared": False, "longitude": None, "latitude": None})
                kept = (await web.get(projects.PATH, headers=by(member))).json()["projects"][0]
                assert kept["shared"] and kept["longitude"] is None and kept["name"] == "一号厂房屋顶"
                assert (await web.put(f"{projects.PATH}/{made['id']}", headers=by(member), json={**change, "latitude": None})).status_code == 422
                assert (await web.put(f"{projects.PATH}/{made['id']}", headers=by(stranger), json=change)).json()["detail"] == "PROJECT_UNKNOWN"
        finally:
            await db.execute("DELETE FROM platform_project WHERE owner_user_id=ANY($1)", people)
            await db.execute("DELETE FROM team WHERE team_id=$1", team)
            await db.execute("DELETE FROM product_user_account WHERE user_id=ANY($1)", people)
            await db.close()
    asyncio.run(run())


@pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")
def test_postgres_shared_projects_stay_with_the_team_when_a_member_goes(monkeypatch):
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    boss, leaver, removed = people = [uuid4() for _ in range(3)]

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        for number, person in enumerate(people):
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,$3,'x','ACTIVE')", person, f"h{person.hex[:20]}", f"交接测试{number}")
        team = await db.fetchval("INSERT INTO team(name,owner_user_id) VALUES('交接测试队',$1) RETURNING team_id", boss)
        await db.execute("INSERT INTO team_member(user_id,team_id,role) VALUES($1,$4,'OWNER'),($2,$4,'MEMBER'),($3,$4,'ADMIN')", boss, leaver, removed, team)
        app = FastAPI()
        app.include_router(projects.create_project_router(runtime, Accounts()))
        app.include_router(teams.create_team_router(runtime, Accounts()))
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
                async def names(person):
                    rows = (await web.get(projects.PATH, headers={"Authorization": str(person)})).json()["projects"]
                    return {row["name"]: (row["mine"], row["shared"]) for row in rows}
                for person, called in ((boss, "负责人"), (leaver, "退出者"), (removed, "被移出者")):
                    for shared in (True, False):
                        answer = await web.post(projects.PATH, headers={"Authorization": str(person)}, json={"name": called + ("共享" if shared else "自留"), "kind": "CI", "stage": "PLAN", "shared": shared})
                        assert answer.status_code == 200
                # One leaves, the other is taken out: the same happens to their projects.
                assert (await web.delete(f"{teams.PATH}/members/{leaver}", headers={"Authorization": str(leaver)})).json()["team"] is None
                assert await names(leaver) == {"退出者自留": (True, False)}
                assert await names(removed) == {"负责人共享": (False, True), "退出者共享": (False, True), "被移出者共享": (True, True), "被移出者自留": (True, False)}
                assert (await web.delete(f"{teams.PATH}/members/{removed}", headers={"Authorization": str(boss)})).status_code == 200
                assert await names(removed) == {"被移出者自留": (True, False)}
                assert await names(boss) == {"负责人共享": (True, True), "负责人自留": (True, False), "退出者共享": (True, True), "被移出者共享": (True, True)}
                # Closing the empty team loses nothing: its owner keeps the projects, shared with nobody.
                assert (await web.delete(teams.PATH, headers={"Authorization": str(boss)})).json()["team"] is None
                assert await names(boss) == {"负责人共享": (True, False), "负责人自留": (True, False), "退出者共享": (True, False), "被移出者共享": (True, False)}
        finally:
            await db.execute("DELETE FROM platform_project WHERE owner_user_id=ANY($1)", people)
            await db.execute("DELETE FROM team WHERE team_id=$1", team)
            await db.execute("DELETE FROM product_user_account WHERE user_id=ANY($1)", people)
            await db.close()
    asyncio.run(run())
