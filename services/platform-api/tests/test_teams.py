"""Teams of the team edition: opening one, inviting, the seats, who may do what, and what a member gets."""
import asyncio
import os
from uuid import UUID, uuid4

from fastapi import FastAPI
import httpx
import pytest

from yhcpower_platform.account_access.service import PostgresEntitlements
from yhcpower_platform.admin_staff.policy import Person, refusal
from yhcpower_platform.teams import routes as teams

PG = os.environ.get("YHC_TEAMS_PG") or os.environ.get("YHC_SETTLEMENT_PG")   # owner role, all migrations


def test_seats_and_codes():
    assert [teams.seats(steps) for steps in (0, 1, 3)] == [20, 30, 50]
    code = teams.new_code()
    assert len(code) == 10 and set(code) <= set(teams.LETTERS)
    assert teams.digest(f" {code[:5].lower()}-{code[5:]} ") == teams.digest(code)


def test_staff_see_the_teams_and_the_owner_sets_the_seats():
    staff = Person("2", "运营", roles=frozenset({"OPERATIONS"}))
    assert refusal(staff, "GET", "/api/v2/admin/teams") is None
    assert refusal(staff, "PUT", "/api/v2/admin/teams/x") == "ADMIN_OWNER_REQUIRED"


class Accounts:
    """Signs in whoever the test names in the header."""
    async def authenticate(self, request):
        return {"userId": request.headers["authorization"]}


@pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")
def test_postgres_a_team_from_opening_to_closing(monkeypatch):
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    monkeypatch.setattr(teams, "person_of", lambda request: Person("1", "负责人", owner=True))
    monkeypatch.setattr(teams, "SEATS", 3)
    boss, helper, worker, late, stranger = people = [uuid4() for _ in range(5)]

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        order = uuid4()
        for number, person in enumerate(people):
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,$3,'x','ACTIVE')", person, f"t{person.hex[:20]}", f"测试{number}")
        await db.execute("INSERT INTO product_payment_order(order_id,user_id,sku,kind,amount_fen,points,state,expires_at,transaction_id,paid_at) VALUES($1,$2,'TEAM','TEAM',100,0,'FULFILLED',now()+interval '1 hour',$3,now())", order, boss, "T" + order.hex)
        await db.execute("INSERT INTO product_oem_entitlement(organization_id,administrator_id,edition,order_id) VALUES($1,$2,'TEAM',$3)", uuid4(), boss, order)
        app = FastAPI()
        app.include_router(teams.create_team_router(runtime, Accounts()))
        app.include_router(teams.create_team_admin_router(runtime))

        async def holder(request, code):   # Stands for WeChat saying who holds the phone.
            return UUID(code)
        app.include_router(teams.create_team_mini_router(runtime, holder))
        held = PostgresEntitlements(runtime)
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
                def by(person):
                    return {"Authorization": str(person)}
                assert (await web.get(teams.PATH)).status_code == 401
                assert (await web.get(teams.PATH, headers=by(boss))).json() == {"team": None, "canCreate": True}
                assert (await web.get(teams.PATH, headers=by(worker))).json() == {"team": None, "canCreate": False}
                # Only who holds the team edition opens a team, and only one.
                assert (await web.post(teams.PATH, headers=by(worker), json={"name": "不行的队"})).json()["detail"] == "TEAM_EDITION_REQUIRED"
                team = (await web.post(teams.PATH, headers=by(boss), json={"name": "某某新能源"})).json()["team"]
                assert (team["name"], team["role"], team["seats"], team["active"], [row["role"] for row in team["members"]]) == ("某某新能源", "OWNER", 3, True, ["OWNER"])
                assert (await web.post(teams.PATH, headers=by(boss), json={"name": "第二个队"})).json()["detail"] == "TEAM_ALREADY_IN_ONE"
                # The code is shown once and works for several people until the seats are full.
                answer = (await web.post(teams.PATH + "/invites", headers=by(boss))).json()
                code = answer["invite"]["code"]
                assert len(answer["team"]["invites"]) == 1 and code not in str(answer["team"])
                assert (await web.post(teams.PATH + "/join", headers=by(helper), json={"code": "ZZZZZZZZZZ"})).json()["detail"] == "TEAM_INVITE_UNKNOWN"
                assert (await held.active(helper)) == []
                joined = (await web.post(teams.PATH + "/join", headers=by(helper), json={"code": code.lower()})).json()["team"]
                assert joined["role"] == "MEMBER" and joined["invites"] == [] and [row["me"] for row in joined["members"]] == [False, True]
                # In the team: the team edition counts for the member too.
                assert [edition for edition, _ in await held.active(helper)] == ["TEAM"] and [edition for edition, _ in await held.active(boss)] == ["TEAM"]
                await web.post(teams.PATH + "/join", headers=by(worker), json={"code": code})
                assert (await web.post(teams.PATH + "/join", headers=by(late), json={"code": code})).json()["detail"] == "TEAM_FULL"
                # From the mini program: the card says which team asks, joining needs a tap, and a manager gets a code to share.
                assert (await web.post(teams.MINI_PATH, json={"code": str(stranger), "action": "read", "invite": code})).json() == {"team": None, "canCreate": False, "invitedTo": "某某新能源"}
                assert (await web.post(teams.MINI_PATH, json={"code": str(stranger), "action": "read", "invite": "ZZZZZZZZZZ"})).json()["invitedTo"] is None
                assert (await web.post(teams.MINI_PATH, json={"code": str(stranger), "action": "invite"})).json()["detail"] == "TEAM_NONE"
                shared = (await web.post(teams.MINI_PATH, json={"code": str(boss), "action": "invite"})).json()["invite"]
                assert shared["team"] == "某某新能源" and len(shared["code"]) == 10
                monkeypatch.setattr(teams, "SEATS", 4)
                answer = (await web.post(teams.MINI_PATH, json={"code": str(stranger), "action": "join", "invite": shared["code"]})).json()
                assert (answer.get("team") or {}).get("role") == "MEMBER", answer
                await web.delete(f"{teams.PATH}/members/{stranger}", headers=by(stranger))
                monkeypatch.setattr(teams, "SEATS", 3)
                # A member manages nothing; a manager invites and takes members out, but not other managers.
                assert (await web.post(teams.PATH + "/invites", headers=by(helper))).json()["detail"] == "TEAM_NOT_ALLOWED"
                assert (await web.put(f"{teams.PATH}/members/{helper}", headers=by(worker), json={"role": "ADMIN"})).json()["detail"] == "TEAM_NOT_ALLOWED"
                roles = (await web.put(f"{teams.PATH}/members/{helper}", headers=by(boss), json={"role": "ADMIN"})).json()["team"]["members"]
                assert [row["role"] for row in roles] == ["OWNER", "ADMIN", "MEMBER"]
                assert (await web.put(f"{teams.PATH}/members/{boss}", headers=by(boss), json={"role": "MEMBER"})).json()["detail"] == "TEAM_MEMBER_UNKNOWN"
                assert (await web.put(teams.PATH, headers=by(helper), json={"name": "某某新能源科技"})).json()["team"]["name"] == "某某新能源科技"
                assert (await web.delete(f"{teams.PATH}/members/{stranger}", headers=by(helper))).json()["detail"] == "TEAM_MEMBER_UNKNOWN"
                # More seats come from the admin; fewer than the people in it is refused.
                listed = (await web.get(teams.ADMIN, params={"search": "某某新能源科技"})).json()
                assert [(row["members"], row["seats"], row["active"], row["owner"]) for row in listed["teams"]] == [(3, 3, True, "测试0")]
                more = (await web.put(f"{teams.ADMIN}/{team['id']}", json={"extraSteps": 1})).json()
                assert [row["seats"] for row in more["teams"] if row["id"] == team["id"]] == [13]
                await web.post(teams.PATH + "/join", headers=by(late), json={"code": code})
                monkeypatch.setattr(teams, "SEATS", 0)
                assert (await web.put(f"{teams.ADMIN}/{team['id']}", json={"extraSteps": 0})).json()["detail"] == "TEAM_SEATS_IN_USE"
                monkeypatch.setattr(teams, "SEATS", 3)
                # Leaving and being taken out: back to one's own edition at once.
                assert (await web.delete(f"{teams.PATH}/members/{worker}", headers=by(helper))).json()["team"]["role"] == "ADMIN"
                assert (await held.active(worker)) == []
                assert (await web.delete(f"{teams.PATH}/members/{late}", headers=by(late))).json() == {"team": None, "canCreate": False}
                assert (await web.delete(f"{teams.PATH}/members/{boss}", headers=by(boss))).json()["detail"] == "TEAM_OWNER_STAYS"
                # A taken-back code no longer works. Only an empty team is closed.
                for invite in (await web.get(teams.PATH, headers=by(boss))).json()["team"]["invites"]:
                    await web.delete(f"{teams.PATH}/invites/{invite['id']}", headers=by(boss))
                assert (await web.post(teams.PATH + "/join", headers=by(late), json={"code": code})).json()["detail"] == "TEAM_INVITE_UNKNOWN"
                assert (await web.delete(teams.PATH, headers=by(boss))).json()["detail"] == "TEAM_NOT_EMPTY"
                await web.delete(f"{teams.PATH}/members/{helper}", headers=by(boss))
                assert (await web.delete(teams.PATH, headers=by(boss))).json() == {"team": None, "canCreate": True}
        finally:
            await db.execute("DELETE FROM team WHERE owner_user_id=$1", boss)
            await db.execute("DELETE FROM product_oem_entitlement WHERE administrator_id=$1", boss)
            await db.execute("DELETE FROM product_payment_order WHERE order_id=$1", order)
            await db.execute("DELETE FROM product_user_account WHERE user_id=ANY($1)", people)
            await db.close()
    asyncio.run(run())
