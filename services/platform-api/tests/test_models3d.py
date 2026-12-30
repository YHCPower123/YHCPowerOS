"""3D管理: what may be published, which files are kept, and that each user only meets their own models."""
import asyncio
from base64 import b64encode
import gzip
import json
import re
import os
from pathlib import Path
import struct
from uuid import uuid4

from fastapi import FastAPI
import httpx
import pytest

from yhcpower_platform.admin_staff.policy import Person, refusal
from yhcpower_platform.calculation_rules.models import CalculationRuleError
from yhcpower_platform.calculation_rules.repository import InMemoryCalculationRuleRepository
from yhcpower_platform.calculation_rules.service import CalculationRuleService
from yhcpower_platform.identity_oem.account_routes import is_account_consumer_request
from yhcpower_platform.identity_oem.account_service import AccountError
from yhcpower_platform.knowledge.visual_references import SCENES, visual_references
from yhcpower_platform.models3d.files import ModelFileError, check_model, check_thumb, file_id
from yhcpower_platform.models3d.models import MODELS, SCENES_KEY, TWINS, VISUAL, defaults
from yhcpower_platform.models3d.repository import PostgresModelRepository
from yhcpower_platform.models3d.routes import ADMIN_TWINS, OWN, OWN_TWINS, PATH, create_models3d_router
from yhcpower_platform.models3d.service import INTERIORS, Models3dService

ADMIN = "10000000-0000-4000-8000-000000000001"
ONE, TWO = str(uuid4()), str(uuid4())
MIGRATIONS = Path(__file__).resolve().parents[3] / "database/postgres/migrations"
SCENES_REWORKED = MIGRATIONS / "000154_scenes_3d_reworked.up.sql"
SCENES_RENEWED = Path(__file__).resolve().parents[3] / "database/postgres/migrations/000153_scenes_3d_renewed.up.sql"
TWINS_MIGRATION = MIGRATIONS / "000181_twins_3d.up.sql"
MIGRATION = Path(__file__).resolve().parents[3] / "database/postgres/migrations/000152_models_3d.up.sql"
LIBRARY = Path(__file__).resolve().parents[3] / "apps/desktop/frontend/public/models3d"
THUMB = b"RIFF\x04\x00\x00\x00WEBPVP8 "


def glb(**document):
    text = json.dumps({"asset": {"version": "2.0"}, "meshes": [{}], **document}).encode()
    text += b" " * (-len(text) % 4)
    return gzip.compress(struct.pack("<4sIII4s", b"glTF", 2, 20 + len(text), len(text), b"JSON") + text)


class Memory:
    def __init__(self):
        self.files, self.rows, self.twins = {}, {}, {}

    async def keep(self, name, data, actor):
        self.files.setdefault(name, data)

    async def file(self, name):
        return self.files.get(name)

    async def missing(self, files):
        return [name for name in files if name not in self.files]

    async def own(self, owner):
        return [row[0] for (user, _), row in self.rows.items() if user == owner]

    async def own_file(self, owner, model):
        row = self.rows.get((owner, model))
        return row and row[1]

    async def save_own(self, owner, model, name, products, new=None):
        old = self.rows.get((owner, model))
        if new is None and old is None:
            return None
        self.rows[owner, model] = {"id": model, "name": name, "products": products}, new[1] if new else old[1]
        return self.rows[owner, model][0]

    async def remove_own(self, owner, model):
        self.rows.pop((owner, model), None)

    async def own_twins(self, owner):
        return [row for (user, _), row in self.twins.items() if user == owner]

    async def save_twin(self, owner, twin, name, site, projects, units):
        self.twins[owner, twin] = {"id": twin, "name": name, "site": site, "projects": projects, "units": units}
        return self.twins[owner, twin]

    async def remove_twin(self, owner, twin):
        self.twins.pop((owner, twin), None)

    async def user_twins(self):
        return [{"name": row["name"], "site": row["site"]} for row in self.twins.values()]


class Accounts:
    async def authenticate(self, request):
        user = request.headers.get("authorization", "")[7:]
        if user not in (ONE, TWO):
            raise AccountError("ACCOUNT_SESSION_REQUIRED", 401)
        return {"userId": user}


class Gate:
    async def require_platform_administrator(self, request):
        return {"subject": {"user": {"userId": ADMIN}}}


async def is_member(user):
    return str(user) == ONE


def site(repository=None):
    rules = InMemoryCalculationRuleRepository()
    service = Models3dService(rules, repository or Memory(), keep_seconds=-1)
    app = FastAPI()
    app.include_router(create_models3d_router(service, Accounts(), Gate(), member=is_member))
    client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
    return client, service, CalculationRuleService(rules, checks={MODELS: service.check_files})


def signed(user):
    return {"authorization": f"Bearer {user}"}


def own(**change):
    return {"name": "我的柜子", "products": ["p1"], "file": {
        "model": b64encode(glb()).decode(), "thumb": b64encode(THUMB).decode(), "size": [1, 2, 1], "floor": 0}, **change}


def test_migration_publishes_what_the_server_describes():
    parts = MIGRATION.read_text(encoding="utf-8").split("$rule$")
    shipped = dict(zip((MODELS, SCENES_KEY, VISUAL), map(json.loads, parts[1::2])))
    renewed = re.findall(r"\(\d+,'([^']+)','[^']*','([^']+)'\)", SCENES_RENEWED.read_text(encoding="utf-8"))
    names = dict(re.findall(r"\('([^']+)','[^']+','([^']+)'\)", SCENES_REWORKED.read_text(encoding="utf-8")))
    assert len(names) == 3
    shipped[SCENES_KEY] = {"scenes": [{"id": key, "name": names.get(key, name), "hidden": False} for key, name in renewed]}
    shipped[TWINS] = json.loads(TWINS_MIGRATION.read_text(encoding="utf-8").split("$rule$")[1])
    assert shipped == defaults()
    for key, content in defaults().items():
        assert CalculationRuleService.validate(key, content) == content


@pytest.mark.parametrize("data,code", [
    (b"\x1f\x8bnothing", "MODEL_3D_FILE_INVALID"),
    (gzip.compress(b"glTF"), "MODEL_3D_FILE_INVALID"),
    (glb(meshes=[]), "MODEL_3D_FILE_INVALID"),
    (glb(images=[{"uri": "https://example.com/a.png"}]), "MODEL_3D_FILE_INVALID"),
    (glb() + b"more", "MODEL_3D_FILE_INVALID"),
    (gzip.compress(bytes(33 * 1024 * 1024)), "MODEL_3D_FILE_TOO_LARGE"),
])
def test_only_complete_models_are_kept(data, code):
    with pytest.raises(ModelFileError, match=code):
        check_model(data)
    assert check_model(glb())
    with pytest.raises(ModelFileError, match="MODEL_3D_PICTURE_INVALID"):
        check_thumb(b"<svg/>")




def test_admin_publishes_and_everybody_reads():
    async def run():
        client, service, rules = site()
        async with client:
            assert (await client.get(PATH)).json()["revision"] == "0.0.0.0"
            item = {"id": "new-1", "name": "新柜子", "group": "储能", "products": ["p1"], "size": [1, 2, 1], "floor": 0}
            with pytest.raises(CalculationRuleError, match="没有上传成功"):
                await rules.save("CN", MODELS, {"models": [{**item, "file": "a" * 32, "thumb": "b" * 32, "bytes": 5}]}, 0, ADMIN)
            model = (await client.post("/api/v2/admin/models-3d/files", content=glb())).json()
            thumb = (await client.post("/api/v2/admin/models-3d/files", content=THUMB)).json()
            await rules.save("CN", MODELS, {"models": [{**item, **model, "thumb": thumb["file"]}]}, 0, ADMIN)
            assert (await client.get(PATH)).json()["models"] == []  # a draft stays in the admin
            await rules.publish("CN", MODELS, 1, "", ADMIN)
            await rules.save("CN", VISUAL, {"extra": "多云"}, 0, ADMIN)
            await rules.publish("CN", VISUAL, 1, "", ADMIN)
            answer = (await client.get(PATH)).json()
            assert answer["revision"] == "1.0.1.0" and answer["models"][0]["name"] == "新柜子"
            assert "extra" not in answer["visual"] and (await service.visual())["extra"] == "多云"
            file = await client.get(f"{PATH}/files/{model['file']}")
            assert file.content == glb() and "immutable" in file.headers["cache-control"]
            assert (await client.get(f"{PATH}/files/{'0' * 32}")).status_code == 404
    asyncio.run(run())


@pytest.mark.parametrize("models,reason", [
    ([{"id": "a", "products": ["p"]}, {"id": "b", "products": ["p"]}], "只能选一个"),
    ([{"id": "a"}, {"id": "a"}], "出现了两次"),
    ([{"id": "a", "file": "a" * 32}], "不完整"),
])
def test_unclear_libraries_are_refused(models, reason):
    with pytest.raises(CalculationRuleError, match=reason):
        CalculationRuleService.validate(MODELS, {"models": models})


def test_scenes_follow_the_admin():
    article = ("SG-SERIES-PV", 2)
    assert [item["assetId"] for item in visual_references(*article)] == ["commercial-lv", "pv-assets"]
    assert [(item["assetId"], item["label"]) for item in visual_references(*article, names={"pv-assets": "看组件"})] == [("pv-assets", "看组件")]
    pages = Path(LIBRARY).parent / "visual-v62"
    assert all((pages / entry.split("?")[0]).is_file() for _, entry in SCENES.values())




def test_each_user_keeps_their_own_models():
    async def run():
        client, *_ = site()
        model = f"{OWN}/{uuid4()}"
        async with client:
            assert (await client.get(OWN)).status_code == 401
            assert (await client.put(model, json=own(file=None), headers=signed(ONE))).status_code == 404
            assert (await client.put(model, json=own(), headers=signed(ONE))).status_code == 200
            assert (await client.put(model, json=own(name="改名", file=None), headers=signed(ONE))).json()["name"] == "改名"
            assert (await client.get(OWN, headers=signed(TWO))).json() == {"items": []}
            assert (await client.get(model + "/file", headers=signed(TWO))).status_code == 404
            assert (await client.get(model + "/file", headers=signed(ONE))).status_code == 200
            bad = own()
            bad["file"]["model"] = b64encode(b"\x1f\x8b").decode()
            assert (await client.put(model, json=bad, headers=signed(ONE))).status_code == 422
            await client.delete(model, headers=signed(TWO))
            assert len((await client.get(OWN, headers=signed(ONE))).json()["items"]) == 1
            await client.delete(model, headers=signed(ONE))
            assert (await client.get(OWN, headers=signed(ONE))).json() == {"items": []}
    asyncio.run(run())


@pytest.mark.parametrize("twins,reason", [
    ([{"id": "a", "name": "甲", "site": "pv", "projects": ["p"]}, {"id": "b", "name": "乙", "site": "pv", "projects": ["p"]}], "只能选一个"),
    ([{"id": "a", "name": "甲", "site": "pv"}, {"id": "a", "name": "乙", "site": "pv"}], "出现了两次"),
    ([{"id": "a", "name": "甲", "site": "moon"}], "CALCULATION_RULE_INVALID"),
])
def test_unclear_twins_are_refused(twins, reason):
    with pytest.raises(CalculationRuleError) as found:
        CalculationRuleService.validate(TWINS, {"twins": twins})
    assert reason in found.value.code


def test_published_twins_reach_everybody_and_own_twins_only_their_owner():
    async def run():
        client, _, rules = site()
        async with client:
            assert [row["id"] for row in (await client.get(PATH)).json()["twins"]] == ["example-factory", "example-park"]
            one = {"id": "a", "name": "甲", "site": "pv", "projects": ["p"], "hidden": False}
            await rules.save("CN", TWINS, {"twins": [one, {**one, "id": "b", "hidden": True}]}, 0, ADMIN)
            await rules.publish("CN", TWINS, 1, "", ADMIN)
            assert (await client.get(PATH)).json()["twins"][0] == one
            path, body = f"{OWN_TWINS}/{uuid4()}", {"name": "一厂", "site": "factory", "projects": ["x"], "units": {"meter-1": 2}}
            assert (await client.put(path, json=body)).status_code == 401
            assert (await client.put(path, json=body, headers=signed(ONE))).json()["units"] == {"meter-1": 2}
            for wrong in ({**body, "site": "moon"}, {**body, "units": {"a": -1}}, {**body, "owner": TWO}):
                assert (await client.put(path, json=wrong, headers=signed(ONE))).status_code == 422
            assert (await client.get(OWN_TWINS, headers=signed(TWO))).json() == {"items": []}
            await client.delete(path, headers=signed(TWO))
            assert (await client.get(ADMIN_TWINS)).json() == {"items": [{"name": "一厂", "site": "factory"}]}
            await client.delete(path, headers=signed(ONE))
            assert (await client.get(OWN_TWINS, headers=signed(ONE))).json() == {"items": []}
    asyncio.run(run())


def test_staff_prepare_and_the_owner_publishes():
    staff = Person("2", "同事", roles=("PRODUCTS",))
    for key in (MODELS, SCENES_KEY, VISUAL, TWINS):
        assert refusal(staff, "PUT", f"/api/v2/admin/calculation-rules/{key}/draft") is None
        assert refusal(staff, "POST", f"/api/v2/admin/calculation-rules/{key}/publish") == "ADMIN_OWNER_REQUIRED"
        assert refusal(Person("3", "别人", roles=("DATA",)), "PUT", f"/api/v2/admin/calculation-rules/{key}/draft") == "ADMIN_ROLE_REQUIRED"
    assert refusal(staff, "POST", "/api/v2/admin/models-3d/files") is None


def test_the_desktop_session_may_ask_for_them():
    def allowed(method, path):
        return bool(is_account_consumer_request(type("R", (), {"method": method, "url": type("U", (), {"path": path})})))
    model = f"{OWN}/{uuid4()}"
    assert all(allowed(method, path) for method, path in (
        ("GET", OWN), ("PUT", model), ("DELETE", model), ("GET", model + "/file"), ("GET", f"{PATH}/interior/{'a' * 32}"),
        ("GET", OWN_TWINS), ("PUT", f"{OWN_TWINS}/{uuid4()}"), ("DELETE", f"{OWN_TWINS}/{uuid4()}")))
    assert not allowed("POST", model) and not allowed("GET", f"{PATH}/interior/x")


@pytest.mark.skipif(not os.environ.get("YHC_MODELS3D_PG"), reason="needs a disposable database with every migration")
def test_the_database_keeps_owners_apart_and_products_single():
    async def run():
        import asyncpg
        url = os.environ["YHC_MODELS3D_PG"]
        db = await asyncpg.connect(url)
        for user in (ONE, TWO):
            await db.execute("INSERT INTO public.product_user_account(user_id,login_name,display_name,status,password_hash) "
                             "VALUES($1::uuid,$2,'试用','ACTIVE','fixture')", user, "m3d-" + user[:8])
        repository = PostgresModelRepository(url)
        first, second = str(uuid4()), str(uuid4())
        new = ("a" * 32, glb(), THUMB, [1.0, 2.0, 1.0], 0.0)
        await repository.save_own(ONE, first, "一", ["p1", "p2"], new)
        await repository.save_own(TWO, first, "别人的", ["p1"], new)
        await repository.save_own(ONE, second, "二", ["p2"], new)
        assert {row["name"]: row["products"] for row in await repository.own(ONE)} == {"一": ["p1"], "二": ["p2"]}
        assert [row["products"] for row in await repository.own(TWO)] == [["p1"]]
        await repository.remove_own(TWO, second)
        assert len(await repository.own(ONE)) == 2 and await repository.own_file(TWO, second) is None
        await repository.keep("c" * 32, THUMB, ADMIN)
        assert await repository.missing(["c" * 32, "d" * 32]) == ["d" * 32]
        for _ in range(98):
            await repository.save_own(ONE, str(uuid4()), "多", [], new)
        with pytest.raises(ModelFileError, match="MODEL_3D_LIMIT_REACHED"):
            await repository.save_own(ONE, str(uuid4()), "太多", [], new)
        plant, office = str(uuid4()), str(uuid4())
        await repository.save_twin(ONE, plant, "一厂", "factory", ["a", "b"], {"m": 1})
        await repository.save_twin(TWO, plant, "别人的", "pv", ["a"], {})
        await repository.save_twin(ONE, office, "二厂", "pv", ["b"], {})
        assert {row["name"]: (row["projects"], row["units"]) for row in await repository.own_twins(ONE)} == {"一厂": (["a"], {"m": 1}), "二厂": (["b"], {})}
        assert {row["user"] for row in await repository.user_twins()} == {"试用"}
        await repository.remove_twin(TWO, plant)
        assert await repository.own_twins(TWO) == [] and len(await repository.own_twins(ONE)) == 2
        assert await db.fetchval("SELECT count(*) FROM public.publication_status() WHERE kind='MODELS_3D'") == 1
        await db.execute("DELETE FROM public.product_user_account WHERE user_id=ANY($1::uuid[])", [ONE, TWO])
        await db.close()
    asyncio.run(run())
