import asyncio
from datetime import date, datetime, timedelta, timezone
import os
from uuid import uuid4

from fastapi import FastAPI
import httpx
import pytest

from yhcpower_platform.build_records import routes as build
from yhcpower_platform.projects import routes as projects
from yhcpower_platform.upkeep import routes as upkeep

PG = os.environ.get("YHC_TEAMS_PG")
BEIJING = timezone(timedelta(hours=8))


class Accounts:
    async def authenticate(self, request):
        value = request.headers.get("authorization")
        return {"userId": value} if value else None


@pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")
def test_postgres_devices_and_days_to_watch(monkeypatch):
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    owner, chief, worker, stranger = people = [uuid4() for _ in range(4)]
    today = datetime.now(BEIJING).date()
    on = lambda days: (today + timedelta(days=days)).isoformat()

    async def run():
        import asyncpg
        db, plain = await asyncpg.connect(PG), await asyncpg.connect(runtime)
        for number, person in enumerate(people):
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,$3,'x','ACTIVE')", person, f"d{person.hex[:20]}", f"到期测试{number}")
            await db.execute("INSERT INTO product_mini_member(user_id,open_id) VALUES($1,$2)", person, f"open-{person.hex}")
        team = await db.fetchval("INSERT INTO team(name,owner_user_id) VALUES('到期测试队',$1) RETURNING team_id", chief)
        await db.execute("INSERT INTO team_member(user_id,team_id,role) VALUES($1,$4,'OWNER'),($2,$4,'MEMBER'),($3,$4,'MEMBER')", chief, owner, worker, team)
        project = await db.fetchval("INSERT INTO platform_project(project_code,name,kind,owner_user_id,team_id) VALUES($1,'三号厂房','CI',$2,$3) RETURNING project_id", f"YP{uuid4().int % 10**8:08d}", owner, team)
        app = FastAPI()
        app.include_router(upkeep.create_upkeep_router(runtime, Accounts()))
        app.include_router(projects.create_project_router(runtime, Accounts()))
        base = f"{build.PROJECTS}/{project}/upkeep"
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
                async def ask(person, method, tail="", body=None):
                    answer = await web.request(method, base + tail, json=body, headers={"Authorization": str(person)} if person else {})
                    return answer.json() if answer.status_code == 200 else answer.json()["detail"]
                inverter = {"kind": "INVERTER", "name": "1 号逆变器", "brand": "示例牌", "serials": [" SN-1 ", "SN-2"], "quantity": 2, "deliveredOn": on(-700), "warrantyUntil": on(20)}
                assert await ask(None, "GET") == "ACCOUNT_SIGN_IN_REQUIRED"
                assert await ask(stranger, "GET") == await ask(stranger, "POST", "/devices", inverter) == "PROJECT_UNKNOWN"
                assert (await web.post(base + "/devices", json={**inverter, "warrantyUntil": on(-701)}, headers={"Authorization": str(owner)})).status_code == 422
                # A member adds a device; the end of its warranty is watched without being written down again.
                answer = await ask(worker, "POST", "/devices", inverter)
                (device,), (warranty,) = answer["devices"], answer["dates"]
                assert device["serialCount"] == 2 and "serials" not in device and await ask(chief, "GET", f"/devices/{device['id']}") == {"serials": ["SN-1", "SN-2"]}
                assert (warranty["id"], warranty["kind"], warranty["title"], warranty["days"], warranty["device"], warranty["handledOn"]) == (device["id"], "WARRANTY", "1 号逆变器", 20, True, None)
                assert await ask(stranger, "GET", f"/devices/{device['id']}") == "PROJECT_UNKNOWN" and await ask(owner, "GET", f"/devices/{uuid4()}") == "BUILD_UPKEEP_UNKNOWN"
                # The days somebody writes down. Another member may neither change nor remove them.
                await ask(owner, "POST", "/dates", {"kind": "INSURANCE", "title": "财产险", "dueOn": on(0)})
                answer = await ask(owner, "POST", "/dates", {"kind": "PERMIT", "title": "经营许可", "dueOn": on(90), "daysBefore": 60})
                insurance, permit = (next(row for row in answer["dates"] if row["title"] == title) for title in ("财产险", "经营许可"))
                assert [row["title"] for row in answer["dates"]] == ["财产险", "1 号逆变器", "经营许可"]
                assert await ask(worker, "PUT", f"/dates/{permit['id']}/handled", {"handled": True}) == await ask(worker, "DELETE", f"/dates/{permit['id']}") == "BUILD_NOT_ALLOWED"
                assert [row["canChange"] for row in (await ask(worker, "GET"))["dates"]] == [False, True, False] and [row["canChange"] for row in (await ask(chief, "GET"))["dates"]] == [True] * 3
                # On the cards: only what is close.
                async def close(person):
                    return [(row["title"], row["days"]) for row in (await web.get(projects.PATH, headers={"Authorization": str(person)})).json()["dues"]]
                assert await close(worker) == [("财产险", 0), ("1 号逆变器", 20)] and await close(stranger) == []

                # Told once from 9 o'clock on: to the owner of the project and to who manages the team.
                async def remind(days=0, hour=9):
                    at = datetime.combine(today + timedelta(days=days), datetime.min.time(), BEIJING) + timedelta(hours=hour)
                    before = await db.fetchval("SELECT coalesce(max(message_id),0) FROM user_message")
                    await plain.execute("SELECT public.project_due_remind($1)", at)
                    return sorted((people.index(row["user_id"]), row["title"], row["detail"]) for row in
                                  await db.fetch("SELECT * FROM user_message WHERE message_id>$1 AND user_id=ANY($2)", before, people))
                await db.execute("UPDATE project_due_job SET last_day='2000-01-01'")
                said = lambda days: f"{(today + timedelta(days=days)).month}月{(today + timedelta(days=days)).day}日"
                assert await remind(hour=8) == []
                first = [("保险已到期", f"{said(0)}，三号厂房：财产险"), ("质保即将到期", f"{said(20)}，三号厂房：1 号逆变器")]
                assert await remind() == [(who, *text) for who in (0, 1) for text in first]
                assert await remind(hour=15) == [] and await remind(1) == []
                assert [text for who, *text in await remind(20) if who == 0] == [["质保已到期", f"{said(20)}，三号厂房：1 号逆变器"]]
                # Another end is watched and told anew; two at once make one message; what was dealt with is left alone.
                changed = await ask(chief, "PUT", f"/devices/{device['id']}", {**inverter, "warrantyUntil": on(51)})
                assert next(row["days"] for row in changed["dates"] if row["device"]) == 51
                await ask(owner, "PUT", f"/dates/{insurance['id']}", {"kind": "INSURANCE", "title": "财产险", "dueOn": on(50), "daysBefore": 30})
                await ask(owner, "PUT", f"/dates/{permit['id']}/handled", {"handled": True})
                assert await remind(31) == [(who, "2 项即将到期", f"{said(50)}，三号厂房：财产险等 2 项") for who in (0, 1)]
                handled = await ask(worker, "PUT", f"/devices/{device['id']}/handled", {"handled": True})
                assert [row["handledOn"] for row in handled["dates"] if row["device"]] == [today.isoformat()]
                assert [row[2] for row in await remind(51) if row[0] == 0] == [f"{said(50)}，三号厂房：财产险"]
                kept = await ask(worker, "PUT", f"/devices/{device['id']}", {**inverter, "warrantyUntil": on(51), "note": "已续保"})
                assert next(row["handledOn"] for row in kept["dates"] if row["device"]) == today.isoformat()
                renewed = await ask(worker, "PUT", f"/devices/{device['id']}", {**inverter, "warrantyUntil": on(400)})
                assert next(row["handledOn"] for row in renewed["dates"] if row["device"]) is None
                await ask(worker, "DELETE", f"/devices/{device['id']}")
                gone = await ask(owner, "DELETE", f"/dates/{permit['id']}")
                assert gone["devices"] == [] and [row["title"] for row in gone["dates"]] == ["财产险"]
        finally:
            await db.execute("DELETE FROM user_message WHERE user_id=ANY($1)", people)
            await db.execute("DELETE FROM platform_project WHERE owner_user_id=$1", owner)
            await db.execute("DELETE FROM team WHERE team_id=$1", team)
            await db.execute("DELETE FROM product_mini_member WHERE user_id=ANY($1)", people)
            await db.execute("DELETE FROM product_user_account WHERE user_id=ANY($1)", people)
            await db.close()
            await plain.close()
    asyncio.run(run())
