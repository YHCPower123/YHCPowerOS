"""工程记录: the list of a project from a template, what the people on site write down, files that are never deleted."""
import asyncio
import json
import os
from types import SimpleNamespace
from uuid import UUID, uuid4

from fastapi import FastAPI
import httpx
import pytest

from yhcpower_platform.admin_staff.policy import Person, refusal
from yhcpower_platform.build_records import clearing, routes as build, storage
from yhcpower_platform.build_records.limits import MB
from yhcpower_platform.identity_oem.account_routes import is_account_consumer_request

PG = os.environ.get("YHC_TEAMS_PG") or os.environ.get("YHC_SETTLEMENT_PG")   # owner role, all migrations


def test_the_apps_reach_the_record_and_staff_keep_the_templates():
    def asks(method, path):
        return is_account_consumer_request(SimpleNamespace(method=method, url=SimpleNamespace(path=path)))
    key = "00000000-0000-4000-8000-000000000001"
    base = f"/api/v2/account/projects/{key}/build"
    assert all(asks(*pair) for pair in (("GET", base), ("POST", base), ("POST", base + "/steps"), ("PUT", f"{base}/steps/{key}"), ("POST", f"{base}/steps/{key}/files"),
                                        ("GET", f"{base}/files/{key}"), ("DELETE", f"{base}/files/{key}"), ("GET", "/api/v2/account/build-templates"), ("PUT", f"/api/v2/account/build-templates/{key}"),
                                        ("GET", f"/api/v2/account/projects/{key}/orders"), ("POST", f"/api/v2/account/projects/{key}/orders"), ("PUT", f"/api/v2/account/projects/{key}/orders/{key}")))
    assert not any(asks(*pair) for pair in (("GET", base + "/steps"), ("DELETE", base), ("DELETE", f"{base}/steps/{key}"), ("GET", "/api/v2/admin/build-templates")))
    staff = Person("2", "运营", roles=frozenset({"OPERATIONS"}))
    assert refusal(staff, "GET", "/api/v2/admin/build-templates") is None and refusal(staff, "POST", "/api/v2/admin/build-templates") == "ADMIN_OWNER_REQUIRED"


RULE = "rule_key='ACCOUNT_ACCESS' AND published_revision=(SELECT published_revision FROM calculation_rule_state WHERE rule_key='ACCOUNT_ACCESS')"


async def terms(db, *, file=1, registered=2, oem=3, team=4, pack=1, price=700):
    """Invented numbers in the published rule. Without them those of account_access/models.py count."""
    await db.execute(f"UPDATE calculation_rule_release SET content=content||jsonb_build_object('buildFiles',$1::jsonb) WHERE {RULE}", json.dumps(
        {"fileMb": file, "spaceMb": {"REGISTERED": registered, "OEM": oem, "TEAM_OEM": team}, "addOn": {"gb": pack, "yearlyPriceFen": price}}))


async def no_terms(db):
    await db.execute(f"UPDATE calculation_rule_release SET content=content-'buildFiles' WHERE {RULE}")


class Accounts:
    async def authenticate(self, request):
        return {"userId": request.headers["authorization"]}


@pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")
def test_postgres_a_project_is_built_and_written_down(monkeypatch, tmp_path):
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    monkeypatch.setenv(storage.FOLDER, str(tmp_path))
    monkeypatch.setattr(storage.ObjectStorage, "configured", classmethod(lambda cls: None))
    monkeypatch.setattr(build, "person_of", lambda request: Person("1", "负责人", owner=True))
    boss, worker, stranger = people = [uuid4() for _ in range(3)]
    order = uuid4()
    photo = b"\xff\xd8\xff" + b"0" * 2000

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        for number, person in enumerate(people):
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,$3,'x','ACTIVE')", person, f"b{person.hex[:20]}", f"工程测试{number}")
        team = await db.fetchval("INSERT INTO team(name,owner_user_id) VALUES('工程测试队',$1) RETURNING team_id", boss)
        await db.execute("INSERT INTO team_member(user_id,team_id,role) VALUES($1,$3,'OWNER'),($2,$3,'MEMBER')", boss, worker, team)
        project = await db.fetchval("INSERT INTO platform_project(project_code,name,kind,owner_user_id,team_id) VALUES($1,'二号厂房屋顶','CI',$2,$3) RETURNING project_id",
                                    f"YP{uuid4().int % 10**8:08d}", boss, team)
        await db.execute("INSERT INTO project_stage(project_id,stage) VALUES($1,'RUN')", project)
        app = FastAPI()
        app.include_router(build.create_build_router(runtime, Accounts()))
        app.include_router(build.create_build_admin_router(runtime))

        async def holds(request, code):   # Stands for WeChat saying who holds the phone.
            return UUID(code)
        app.include_router(build.create_build_mini_router(runtime, holds))
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
                def by(person, **more):
                    return {"Authorization": str(person), **more}
                base = f"{build.PROJECTS}/{project}/build"
                # The platform's templates come with the program; a team keeps its own beside them.
                listed = (await web.get(build.TEMPLATES, headers=by(worker))).json()
                assert not listed["canKeepOwn"] and {"工商业光伏", "户用光伏", "储能", "风电"} <= {row["name"] for row in listed["templates"]}
                ours = {"name": "我们的屋顶流程", "kind": "CI", "steps": [{"name": "合同签署", "mark": "SIGN", "photos": False}, {"name": "组件安装", "fields": [{"label": "块数", "type": "NUMBER"}]},
                                                                    {"name": "并网验收", "mark": "GRID"}]}
                assert (await web.post(build.TEMPLATES, headers=by(worker), json=ours)).json()["detail"] == "BUILD_TEMPLATE_NOT_ALLOWED"
                own = [row for row in (await web.post(build.TEMPLATES, headers=by(boss), json=ours)).json()["templates"] if row["own"]]
                assert [row["name"] for row in own] == ["我们的屋顶流程"]
                assert (await web.post(build.TEMPLATES, headers=by(boss), json=ours)).json()["detail"] == "BUILD_TEMPLATE_NAME_TAKEN"
                # Nothing yet. A member cannot start the list, a stranger does not see the project.
                assert (await web.get(base, headers=by(worker))).json()["started"] is False
                assert (await web.get(base, headers=by(stranger))).json()["detail"] == "PROJECT_UNKNOWN"
                assert (await web.post(base, headers=by(worker), json={"templateId": own[0]["id"]})).json()["detail"] == "BUILD_NOT_ALLOWED"
                record = (await web.post(base, headers=by(boss), json={"templateId": own[0]["id"]})).json()
                assert [(row["position"], row["name"], row["state"]) for row in record["steps"]] == [(1, "合同签署", "TODO"), (2, "组件安装", "TODO"), (3, "并网验收", "TODO")]
                assert (await web.post(base, headers=by(boss), json={"templateId": own[0]["id"]})).json()["detail"] == "BUILD_STARTED"
                # The building stage opened by itself, and after the running one: marked as added afterwards.
                assert [tuple(row) for row in await db.fetch("SELECT stage,late FROM project_stage WHERE project_id=$1 ORDER BY stage", project)] == [("BUILD", True), ("RUN", False)]
                # A later change of the template does not touch the project.
                await web.put(f"{build.TEMPLATES}/{own[0]['id']}", headers=by(boss), json={**ours, "steps": ours["steps"][:1]})
                # A step that the template did not have.
                record = (await web.post(base + "/steps", headers=by(boss), json={"name": "支架安装", "after": 1})).json()
                assert [row["name"] for row in record["steps"]] == ["合同签署", "支架安装", "组件安装", "并网验收"]
                install = record["steps"][2]["id"]
                # The member on site sends a photo with time and place, and fills in the form.
                sent = await web.post(f"{base}/steps/{install}/files", headers=by(worker, **{"Content-Type": "image/jpeg"}), content=photo,
                                      params={"name": "东侧屋面.jpg", "takenAt": "2025-03-02T10:00:00+08:00", "longitude": "113.93", "latitude": "22.53"})
                step = sent.json()["steps"][2]
                assert step["state"] == "DOING" and [(row["kind"], row["name"], row["bytes"], row["by"], row["latitude"]) for row in step["files"]] == [("PHOTO", "东侧屋面.jpg", len(photo), "工程测试1", 22.53)]
                got = await web.get(f"{base}/files/{step['files'][0]['id']}", headers=by(boss))
                assert got.content == photo and got.headers["content-type"] == "image/jpeg"
                assert (await web.get(f"{base}/files/{step['files'][0]['id']}", headers=by(stranger))).status_code == 404
                # The same from the mini program: a ticket for the code of WeChat, then the own projects under the same rules.
                async def phone(person):
                    return {"X-Mini-Ticket": (await web.post(build.MINI, json={"code": str(person)})).json()["ticket"]}
                held, other = await phone(worker), await phone(stranger)
                assert (await web.get(build.MINI)).status_code == 401 and (await web.get(build.MINI, headers={"X-Mini-Ticket": "x"})).status_code == 401
                assert (await web.get(build.MINI, headers=by(worker))).status_code == 401
                assert (await web.get(build.MINI, headers=other)).json() == {"projects": [], "orders": []}
                assert [(row["id"], row["name"], row["steps"], row["done"]) for row in (await web.get(build.MINI, headers=held)).json()["projects"]] == [(str(project), "二号厂房屋顶", 4, 0)]
                mini = f"{build.MINI}/{project}/build"
                assert (await web.get(mini, headers=held)).json() == (await web.get(base, headers=by(worker))).json()
                assert (await web.get(mini, headers=other)).json()["detail"] == "PROJECT_UNKNOWN" and (await web.get(mini)).status_code == 401
                assert (await web.get(f"{mini}/files/{step['files'][0]['id']}", headers=held)).content == photo
                assert (await web.post(mini, headers=held, json={"templateId": own[0]["id"]})).status_code == 405   # Beginning the work stays with the computer.
                assert (await web.post(f"{base}/steps/{install}/files", headers=by(worker, **{"Content-Type": "application/x-msdownload"}), content=b"MZ", params={"name": "a.exe"})).json()["detail"] == "BUILD_FILE_KIND"
                await terms(db)
                assert (await web.post(f"{base}/steps/{install}/files", headers=by(worker, **{"Content-Type": "image/jpeg"}), content=photo + b"0" * MB, params={"name": "大.jpg"})).json()["detail"] == "BUILD_FILE_TOO_LARGE"
                assert (await web.put(f"{base}/steps/{install}", headers=by(worker), json={"answers": {"别的": "1"}, "state": "DONE"})).json()["detail"] == "BUILD_ANSWER_UNKNOWN"
                done = (await web.put(f"{base}/steps/{install}", headers=by(worker), json={"answers": {"块数": "1280"}, "note": "东侧完成", "state": "DONE"})).json()["steps"][2]
                assert (done["state"], done["doneBy"], done["answers"], done["confirmedAt"]) == ("DONE", "工程测试1", {"块数": "1280"}, None)
                # Only who answers for the project confirms. A confirmed step is closed until the confirmation is taken back.
                assert (await web.put(f"{base}/steps/{install}", headers=by(worker), json={"answers": {"块数": "1280"}, "note": "东侧完成", "state": "DONE", "confirmed": True})).json()["detail"] == "BUILD_NOT_ALLOWED"
                sure = (await web.put(f"{base}/steps/{install}", headers=by(boss), json={"answers": {"块数": "1280"}, "note": "东侧完成", "state": "DONE", "confirmed": True})).json()["steps"][2]
                assert sure["confirmedBy"] == "工程测试0"
                assert (await web.put(f"{base}/steps/{install}", headers=by(worker), json={"answers": {"块数": "9"}, "note": "", "state": "DONE"})).json()["detail"] == "BUILD_STEP_CONFIRMED"
                assert (await web.post(f"{base}/steps/{install}/files", headers=by(worker, **{"Content-Type": "image/jpeg"}), content=photo, params={"name": "后补.jpg"})).json()["detail"] == "BUILD_STEP_CONFIRMED"
                assert (await web.delete(f"{base}/files/{step['files'][0]['id']}", headers=by(worker))).json()["detail"] == "BUILD_STEP_CONFIRMED"
                await web.put(f"{base}/steps/{install}", headers=by(boss), json={"answers": {"块数": "1280"}, "note": "东侧完成", "state": "DONE", "confirmed": False})
                # A wrong photo is marked void and stays in the record. The signed contract is a file of its own kind.
                gone = (await web.delete(f"{base}/files/{step['files'][0]['id']}", headers=by(worker))).json()["steps"][2]["files"]
                assert [row["void"] for row in gone] == [True] and await db.fetchval("SELECT count(*) FROM build_file") >= 1
                signing = record["steps"][0]["id"]
                signed = await web.post(f"{base}/steps/{signing}/files", headers=by(boss, **{"Content-Type": "application/pdf"}), content=b"%PDF-1.4 x", params={"name": "合同.pdf", "signed": "true"})
                assert [row["kind"] for row in signed.json()["steps"][0]["files"]] == ["SIGNED"] and signed.json()["usedBytes"] == len(photo) + 10
                # Room: the account's and, on the data disk, that of the whole site. Nothing refused is kept.
                pdf = by(boss, **{"Content-Type": "application/pdf"})
                send = lambda content, name="二.pdf": web.post(f"{base}/steps/{signing}/files", headers=pdf, content=content, params={"name": name})
                kept = lambda: sorted(path.name for path in tmp_path.rglob("*") if path.is_file())
                assert len(kept()) == 2
                site = await db.fetchval("SELECT coalesce(sum(bytes),0) FROM (SELECT DISTINCT sha256,bytes FROM build_file WHERE place='DISK') kept")
                await terms(db, file=2, registered=1)
                assert (await send(b"%PDF-1.4" + b"0" * MB)).json()["detail"] == "BUILD_STORAGE_FULL"
                await terms(db)
                with monkeypatch.context() as patch:
                    patch.setattr(build, "SITE", site + 5)
                    assert (await send(b"%PDF-1.4 y")).json()["detail"] == "BUILD_SITE_STORAGE_FULL"
                assert len(kept()) == 2
                # The same content again is an entry of its own, and lies on the disk once, also when the site is full.
                with monkeypatch.context() as patch:
                    patch.setattr(build, "SITE", site)
                    assert [row["name"] for row in (await send(b"%PDF-1.4 x", "合同副本.pdf")).json()["steps"][0]["files"]] == ["合同.pdf", "合同副本.pdf"]
                assert len(kept()) == 2
                # How much room there is: by the edition of who owns the project or its team.
                assert (await web.get(base, headers=by(worker))).json()["mostBytes"] == 2 * MB
                await db.execute("INSERT INTO product_payment_order(order_id,user_id,sku,kind,amount_fen,points,state,expires_at,transaction_id,paid_at) VALUES($1,$2,'TEAM','TEAM',100,0,'FULFILLED',now()+interval '1 hour',$3,now())",
                                 order, boss, "T" + order.hex)
                await db.execute("INSERT INTO product_oem_entitlement(organization_id,administrator_id,edition,order_id) VALUES($1,$2,'TEAM',$3)", uuid4(), boss, order)
                shared = (await web.get(base, headers=by(worker))).json()
                assert (shared["mostBytes"], shared["usedBytes"]) == (4 * MB, len(photo) + 20)
                assert not shared["ownRoom"] and (await web.get(base, headers=by(boss))).json()["ownRoom"]
                # Not shared with the team: the same account, the same room.
                await db.execute("UPDATE platform_project SET team_id=NULL WHERE project_id=$1", project)
                alone = (await web.get(base, headers=by(boss))).json()
                assert (alone["mostBytes"], alone["usedBytes"]) == (4 * MB, len(photo) + 20)
                await db.execute("UPDATE platform_project SET team_id=$2 WHERE project_id=$1", project, team)
                # What cannot be kept is not entered, and what is lost is said, not handed out broken.
                with monkeypatch.context() as patch:
                    patch.delenv(storage.FOLDER)
                    assert (await send(b"%PDF-1.4 z")).json()["detail"] == "BUILD_FILE_NOT_KEPT"
                record = (await web.get(base, headers=by(boss))).json()
                contract = record["steps"][0]["files"][0]
                assert len(record["steps"][0]["files"]) == 2
                (tmp_path / contract["sha256"][:2] / contract["sha256"]).write_bytes(b"%PDF-1.4 ?")
                assert (await web.get(f"{base}/files/{contract['id']}", headers=by(boss))).json()["detail"] == "BUILD_FILE_UNREADABLE"
                # With a bucket new files go there, the room of the disk no longer counts, and older ones are still read from the disk.
                cloud = {}

                class Bucket:
                    place, value = "ap-guangzhou/sun-1250000000", {}

                    async def put_bytes(self, name, data):
                        cloud[name] = data

                    async def get(self, name):
                        return cloud[name]
                with monkeypatch.context() as patch:
                    patch.setattr(storage.ObjectStorage, "configured", classmethod(lambda cls: Bucket()))
                    patch.setattr(build, "SITE", 1)
                    there = (await send(b"%PDF-1.4 cloud", "云.pdf")).json()["steps"][0]["files"][-1]
                    assert list(cloud) == [f"build-records/{there['sha256'][:2]}/{there['sha256']}"] and len(kept()) == 2
                    assert (await web.get(f"{base}/files/{there['id']}", headers=by(worker))).content == b"%PDF-1.4 cloud"
                    assert (await web.get(f"{base}/files/{step['files'][0]['id']}", headers=by(boss))).content == photo
                    assert (await web.get(f"{base}/files/{there['id']}", headers=by(stranger))).status_code == 404
                # The content is on the server for a while only. Sent while paying: it stays as long as the project.
                files = lambda record: [(row["name"], row["onServer"], row["keepUntil"] is not None) for step in record["steps"] for row in step["files"]]
                now = (await web.get(base, headers=by(boss))).json()
                assert now["keepDays"] is None and not [name for name, there, ends in files(now) if name == "云.pdf" and (not there or ends)]
                await db.execute("DELETE FROM product_oem_entitlement WHERE administrator_id=$1", boss)
                once, twice = [(await send(b"%PDF-1.4 days", name)).json()["steps"][0]["files"][-1] for name in ("一次.pdf", "两次.pdf")]
                now = (await web.get(base, headers=by(boss))).json()
                assert now["keepDays"] == 15 and ("一次.pdf", True, True) in files(now) and ("云.pdf", True, False) in files(now)
                before, content = now["usedBytes"], tmp_path / once["sha256"][:2] / once["sha256"]
                end = lambda *names: db.execute("UPDATE build_file SET keep_until=now()-interval '1 minute' WHERE name=ANY($1) AND step_id=$2", list(names), UUID(signing))
                read = lambda row: web.get(f"{base}/files/{row['id']}", headers=by(worker))
                # The same content in two entries goes with the later one. The entry stays, reading says why there is nothing.
                await end("一次.pdf")
                assert await clearing.clear(runtime) == 1 and content.is_file()
                assert (await read(once)).status_code == 410 and (await read(once)).json()["detail"] == "BUILD_FILE_NOT_ON_SERVER" and (await read(twice)).content == b"%PDF-1.4 days"
                await end("两次.pdf")
                # Not deleted: nothing is said to be gone, and the next round tries again.
                with monkeypatch.context() as patch:
                    async def stuck(place, sha256):
                        raise storage.ContentError("OSError")
                    patch.setattr(storage, "remove", stuck)
                    assert await clearing.clear(runtime) == 0 and (await read(twice)).status_code == 200
                assert await clearing.clear(runtime) == 1 and not content.exists() and await clearing.clear(runtime) == 0
                now = (await web.get(base, headers=by(boss))).json()
                gone = [row for row in now["steps"][0]["files"] if row["name"] == "两次.pdf"][0]
                assert not gone["onServer"] and (gone["sha256"], gone["bytes"], gone["by"]) == (twice["sha256"], 13, "工程测试0") and now["usedBytes"] == before - 26
                # Sent again it is there again. Paying before the end keeps it.
                again = (await send(b"%PDF-1.4 days", "再传.pdf")).json()["steps"][0]["files"][-1]
                await db.execute("INSERT INTO product_oem_entitlement(organization_id,administrator_id,edition,order_id) VALUES($1,$2,'TEAM',$3)", uuid4(), boss, order)
                await end("再传.pdf")
                assert await clearing.clear(runtime) == 0 and (await read(again)).status_code == 200
                assert await db.fetchval("SELECT keep_until FROM build_file WHERE file_id=$1", UUID(again["id"])) is None
                # The platform's own templates are kept in the admin.
                admin = (await web.post(build.ADMIN, json={"name": "充电站", "kind": "CHARGING", "steps": [{"name": "合同签署", "mark": "SIGN"}]})).json()["templates"]
                made = [row["id"] for row in admin if row["name"] == "充电站"][0]
                assert all(not row["own"] for row in admin)
                await web.delete(f"{build.ADMIN}/{made}")
                assert "充电站" not in {row["name"] for row in (await web.get(build.ADMIN)).json()["templates"]}
        finally:
            await no_terms(db)
            await db.execute("DELETE FROM platform_project WHERE project_id=$1", project)
            await db.execute("DELETE FROM team WHERE team_id=$1", team)
            await db.execute("DELETE FROM product_oem_entitlement WHERE administrator_id=$1", boss)
            await db.execute("DELETE FROM product_payment_order WHERE order_id=$1", order)
            await db.execute("DELETE FROM product_user_account WHERE user_id=ANY($1)", people)
            await db.close()
    asyncio.run(run())


@pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")
@pytest.mark.parametrize("edition", ["PERSONAL", "TEAM"])
def test_postgres_what_was_paid_for_is_never_cleared(monkeypatch, tmp_path, edition):
    """OEM with a project of its own, and a paying team with a shared one: only contents with a day that is over go."""
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    monkeypatch.setenv(storage.FOLDER, str(tmp_path))
    monkeypatch.setattr(storage.ObjectStorage, "configured", classmethod(lambda cls: None))
    boss, order = uuid4(), uuid4()

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,'保存测试','x','ACTIVE')", boss, f"k{boss.hex[:20]}")
        team = None
        if edition == "TEAM":
            team = await db.fetchval("INSERT INTO team(name,owner_user_id) VALUES('保存测试队',$1) RETURNING team_id", boss)
            await db.execute("INSERT INTO team_member(user_id,team_id,role) VALUES($1,$2,'OWNER')", boss, team)
        project = await db.fetchval("INSERT INTO platform_project(project_code,name,kind,owner_user_id,team_id) VALUES($1,'保存','CI',$2,$3) RETURNING project_id",
                                    f"YP{uuid4().int % 10**8:08d}", boss, team)
        step = await db.fetchval("INSERT INTO build_step(project_id,position,name) VALUES($1,1,'施工') RETURNING step_id", project)
        await db.execute("INSERT INTO product_payment_order(order_id,user_id,sku,kind,amount_fen,points,state,expires_at,transaction_id,paid_at) VALUES($1,$2,$3,$3,100,0,'FULFILLED',now()+interval '1 hour',$4,now())",
                         order, boss, edition, "K" + order.hex)
        app = FastAPI()
        app.include_router(build.create_build_router(runtime, Accounts()))
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
                base, me = f"{build.PROJECTS}/{project}/build", {"Authorization": str(boss)}

                async def send(name):
                    answer = await web.post(f"{base}/steps/{step}/files", headers={**me, "Content-Type": "application/pdf"}, content=b"%PDF-1.4 " + name.encode(), params={"name": name})
                    assert answer.status_code in (200, 201), answer.text

                async def files():
                    return {row["name"]: (row["onServer"], row["keepUntil"] is not None) for row in (await web.get(base, headers=me)).json()["steps"][0]["files"]}
                days = lambda: db.fetch("SELECT name FROM build_file WHERE step_id=$1 AND keep_until IS NOT NULL AND content_gone_at IS NULL ORDER BY name", step)
                # Registered: the day is in the database, 15 days ahead. Only the one whose day is over goes.
                await send("over"), await send("open")
                assert await db.fetchval("SELECT bool_and(keep_until-uploaded_at=interval '15 days') FROM build_file WHERE step_id=$1", step)
                await db.execute("UPDATE build_file SET keep_until=now()-interval '1 second' WHERE step_id=$1 AND name='over'", step)
                assert await clearing.clear(runtime) == 1 and await files() == {"over": (False, True), "open": (True, True)}
                # Paying keeps for good what is not over, at once and without the hourly round.
                await db.execute("INSERT INTO product_oem_entitlement(organization_id,administrator_id,edition,order_id) VALUES($1,$2,$3,$4)", uuid4(), boss, edition, order)
                assert await days() == []
                await send("paid")
                assert await days() == [] and await clearing.clear(runtime) == 0
                # The membership ends: nothing gets a day again, nothing goes. Only what is sent now has a day.
                await db.execute("DELETE FROM product_oem_entitlement WHERE administrator_id=$1", boss)
                assert await clearing.clear(runtime) == 0
                await send("after")
                assert [row["name"] for row in await days()] == ["after"]
                assert await files() == {"over": (False, True), "open": (True, False), "paid": (True, False), "after": (True, True)}
                # Even a row that has a day by mistake does not go while the account pays.
                await db.execute("INSERT INTO product_oem_entitlement(organization_id,administrator_id,edition,order_id) VALUES($1,$2,$3,$4)", uuid4(), boss, edition, order)
                await db.execute("UPDATE build_file SET keep_until=now()-interval '1 second' WHERE step_id=$1 AND name='paid'", step)
                assert await db.fetchval(f"SELECT count(*) FROM build_file WHERE step_id=$1 AND {clearing.STILL_DUE}", step) == 0
                assert await clearing.clear(runtime) == 0 and (await files())["paid"] == (True, False)
        finally:
            await db.execute("DELETE FROM platform_project WHERE project_id=$1", project)
            await db.execute("DELETE FROM team WHERE owner_user_id=$1", boss)
            await db.execute("DELETE FROM product_oem_entitlement WHERE administrator_id=$1", boss)
            await db.execute("DELETE FROM product_payment_order WHERE order_id=$1", order)
            await db.execute("DELETE FROM product_user_account WHERE user_id=$1", boss)
            await db.close()
    asyncio.run(run())


@pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")
def test_postgres_room_by_edition_and_bought_room(monkeypatch, tmp_path):
    """Registered, OEM, team; packs add up for a year; after that nothing goes and only new files are refused."""
    runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
    monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
    monkeypatch.setenv(storage.FOLDER, str(tmp_path))
    monkeypatch.setattr(storage.ObjectStorage, "configured", classmethod(lambda cls: None))
    boss, orders = uuid4(), []

    async def run():
        import asyncpg
        db = await asyncpg.connect(PG)
        await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,'空间测试','x','ACTIVE')", boss, f"s{boss.hex[:20]}")
        project = await db.fetchval("INSERT INTO platform_project(project_code,name,kind,owner_user_id) VALUES($1,'空间','CI',$2) RETURNING project_id", f"YP{uuid4().int % 10**8:08d}", boss)
        step = await db.fetchval("INSERT INTO build_step(project_id,position,name) VALUES($1,1,'施工') RETURNING step_id", project)
        state = lambda: db.fetchval("SELECT build_space_state($1)", boss)
        room = lambda: db.fetchval("SELECT (build_space_terms($1)->>'mostBytes')::bigint", boss)

        async def paid(kind, sku):
            orders.append(uuid4())
            await db.execute("INSERT INTO product_payment_order(order_id,user_id,sku,kind,amount_fen,points,state,expires_at,transaction_id,paid_at) VALUES($1,$2,$3,$4,700,0,'FULFILLED',now()+interval '1 hour',$5,now())",
                             orders[-1], boss, sku, kind, "S" + orders[-1].hex)
            if kind == "SPACE_PACK":
                await db.execute("SELECT build_space_pack_add($1)", orders[-1])
            else:
                await db.execute("INSERT INTO product_oem_entitlement(organization_id,administrator_id,edition,order_id) VALUES($1,$2,$3,$4)", uuid4(), boss, kind, orders[-1])
        app = FastAPI()
        app.include_router(build.create_build_router(runtime, Accounts()))
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
                base, me = f"{build.PROJECTS}/{project}/build", {"Authorization": str(boss)}
                send = lambda mark: web.post(f"{base}/steps/{step}/files", headers={**me, "Content-Type": "application/pdf"}, content=mark * (MB * 3 // 4), params={"name": "a.pdf"})
                # A rule from before these numbers existed.
                assert await room() == 100 * MB and json.loads(await state())["offer"]["gb"] == 10
                await terms(db, registered=1, oem=2, team=5)
                assert await room() == 1 * MB
                assert (await send(b"a")).status_code == 200 and (await send(b"b")).json()["detail"] == "BUILD_STORAGE_FULL"
                # A pack: more room, and what is there stays for good. A second one adds up, a renewal adds time.
                await paid("SPACE_PACK", "SPACE-1")
                assert await room() == 1 * MB + 1024 * MB and (await send(b"b")).json()["keepDays"] is None
                assert await db.fetchval("SELECT count(*) FROM build_file WHERE step_id=$1 AND keep_until IS NULL", step) == 2
                await paid("SPACE_PACK", "SPACE-1")
                await paid("SPACE_PACK", "SPACE-1-RENEW")
                now = json.loads(await state())
                assert now["addedBytes"] == 2048 * MB and [pack["renewed"] for pack in now["packs"]].count(True) == 1 and len(now["packs"]) == 3 and now["offer"] == {"gb": 1, "yearlyPriceFen": 700}
                assert await db.fetchval("SELECT bool_and(expires_at=(starts_at AT TIME ZONE 'Asia/Shanghai'+interval '1 year') AT TIME ZONE 'Asia/Shanghai') FROM build_space_pack WHERE owner_user_id=$1", boss)
                # The packs end: nothing goes, nothing gets a day again, only new files are refused.
                await db.execute("UPDATE build_space_pack SET starts_at=starts_at-interval '3 years',expires_at=expires_at-interval '3 years' WHERE owner_user_id=$1", boss)
                assert await room() == 1 * MB and await clearing.clear(runtime) == 0
                now = (await web.get(base, headers=me)).json()
                assert now["usedBytes"] > now["mostBytes"] and [(row["onServer"], row["keepUntil"]) for row in now["steps"][0]["files"]] == [(True, None)] * 2
                assert (await send(b"c")).json()["detail"] == "BUILD_STORAGE_FULL"
                assert (await web.get(f"{base}/files/{now['steps'][0]['files'][0]['id']}", headers=me)).status_code == 200
                # OEM, then the team edition.
                await paid("PERSONAL", "PERSONAL")
                assert await room() == 2 * MB
                await paid("TEAM", "TEAM")
                assert await room() == 5 * MB
        finally:
            await no_terms(db)
            await db.execute("DELETE FROM platform_project WHERE project_id=$1", project)
            await db.execute("DELETE FROM product_oem_entitlement WHERE administrator_id=$1", boss)
            await db.execute("DELETE FROM build_space_pack WHERE owner_user_id=$1", boss)
            await db.execute("DELETE FROM product_payment_order WHERE order_id=ANY($1)", orders)
            await db.execute("DELETE FROM product_user_account WHERE user_id=$1", boss)
            await db.close()
    asyncio.run(run())
