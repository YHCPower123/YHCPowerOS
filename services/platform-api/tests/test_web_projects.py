"""Projects made in the browser: their input is kept in the cloud, comes back in another browser and can be removed."""
import asyncio
import base64
import json
import os
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4
import zipfile

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
import pytest

from account_access_fixture import add_account_access
from test_cloud_project_full import input_only_full
from test_product_commerce import fixture_admin, owned_database, repositories, seed_account
from yhcpower_platform import cloud_project
from yhcpower_platform.cloud_project import CloudProjectRepository, create_cloud_project_router
from yhcpower_platform.temporary_relay import TemporaryRelay

ORIGIN = "https://approved-local.invalid"


def draft(name="惠州光储", **extra):
    return {"schemaVersion": 4, "projectName": name, "countryCode": "CN", "couplingWorkspace": {"schemaVersion": 1, "input": {}}, **extra}


class Web:
    def __init__(self, user):
        self.user = user

    async def current_user(self, request):
        return {"userId": str(self.user)}

    def check(self, request, write=False):
        if request.headers.get("origin") != ORIGIN:
            raise HTTPException(403, "WEB_LOGIN_ORIGIN_REJECTED")


class Files(CloudProjectRepository):
    """The real packages on disk; the version bookkeeping of the database in memory."""
    def __init__(self, root):
        super().__init__("unused", root)
        self.heads = {}

    async def save(self, owner, project, digest, size, temporary, source="DESKTOP", base=None, **options):
        if (owner, project) in self.heads and self.heads[owner, project] != base:
            raise HTTPException(409, "CLOUD_PROJECT_VERSION_CHANGED")
        (self.root / f"{digest}.zip").write_bytes(temporary.read_bytes())
        self.heads[owner, project] = digest
        return {"used": len(self.heads)}

    async def package(self, owner, project):
        digest = self.heads.get((owner, project))
        return digest and (self.root / f"{digest}.zip", digest)

    async def remove(self, owner, project):
        return self.heads.pop((owner, project), None) is not None


@pytest.fixture
def site(tmp_path):
    files, owner = Files(tmp_path), uuid4()
    app = FastAPI()
    app.include_router(create_cloud_project_router(None, files, Web(owner)))
    return TestClient(app, headers={"origin": ORIGIN}), files, owner


def send(client, project, name="惠州光储", **body):
    return client.post("/api/v2/projects/cloud/h5", json={"projectId": str(project), "name": name, "attachments": [], **body})


def test_input_comes_back_and_survives_an_attachment(site):
    client, _, _ = site
    project, path = uuid4(), "/api/v2/projects/cloud"
    first = send(client, project, draft=draft())
    assert first.status_code == 200, first.text
    again = client.get(f"{path}/{project}/draft").json()
    assert again["draft"] == draft() and again["name"] == "惠州光储" and again["revision"] == first.json()["revision"]
    assert send(client, project, revision="0" * 64, draft=draft()).json()["detail"] == "CLOUD_PROJECT_VERSION_CHANGED"
    file = {"name": "电费单.txt", "base64": base64.b64encode(b"bill").decode()}
    added = send(client, project, "新名称", revision=again["revision"], attachments=[file])
    assert added.status_code == 200, added.text
    third = client.get(f"{path}/{project}/draft").json()
    assert third["draft"] == draft("新名称") and [item["name"] for item in third["attachments"]] == ["电费单.txt"]


def test_the_list_gets_the_same_fields_without_the_large_parts(site):
    client, _, _ = site
    project, content = uuid4(), draft()
    workspace = content["couplingWorkspace"] = {"input": {
        "common": {"provinceObjectId": "p", "cityObjectId": "c", "countyObjectId": None, "annualEnergyKwh": "1"}, "models": ["PV"],
        "modelInputs": {"PV": {"rows": ["x"] * 1000}}, "load": {"values": [1]}, "bill": {"months": [{"totalKwh": None, "file": "x"}, {"totalKwh": "2"}]}},
        "adopted": {"preparation": {"regions": [{"regionObjectId": item, "displayName": item} for item in ("p", "c", "other")], "climate": [0] * 1000}}}
    assert send(client, project, draft=content).status_code == 200
    full, short = (client.get(f"/api/v2/projects/cloud/{project}/{part}").json() for part in ("draft", "summary"))
    assert {key: short[key] for key in full if key not in ("draft", "attachments")} == {key: full[key] for key in full if key not in ("draft", "attachments")}
    assert short["draft"] == {"projectName": content["projectName"], "countryCode": content["countryCode"], "couplingWorkspace": {
        "input": {"common": workspace["input"]["common"], "models": ["PV"], "load": {}, "bill": {"months": [{"totalKwh": None}, {"totalKwh": "2"}]}},
        "adopted": {"preparation": {"regions": workspace["adopted"]["preparation"]["regions"][:2]}}}}
    assert client.get(f"/api/v2/projects/cloud/{uuid4()}/summary").status_code == 404


def test_a_new_project_has_no_name_yet(site):
    client, _, _ = site
    project = uuid4()
    first = send(client, project, "未命名项目", draft=draft(""))
    assert first.status_code == 200, first.text
    file = {"name": "a.txt", "base64": "YQ=="}
    assert send(client, project, "未命名项目", revision=first.json()["revision"], attachments=[file]).status_code == 200
    assert client.get(f"/api/v2/projects/cloud/{project}/draft").json()["draft"]["projectName"] == ""


@pytest.mark.parametrize("wrong", [draft("别的名称"), draft() | {"schemaVersion": 1}, draft() | {"couplingWorkspace": None}, [], "x"])
def test_an_incomplete_input_is_refused(site, wrong):
    client, files, _ = site
    assert send(client, uuid4(), draft=wrong).status_code == 422
    assert not files.heads


def test_a_project_without_input_and_one_from_the_computer_have_no_browser_draft(site, tmp_path):
    client, files, owner = site
    plain = uuid4()
    assert send(client, plain).status_code == 200
    simple = client.get(f"/api/v2/projects/cloud/{plain}/draft").json()
    assert simple["draft"] is None and simple["editable"] is True
    assert client.get(f"/api/v2/projects/cloud/{plain}/summary").json()["draft"] is None
    project, package = input_only_full(tmp_path)
    digest = "d" * 64
    package.rename(tmp_path / f"{digest}.zip")
    files.heads[owner, project] = digest
    complete = client.get(f"/api/v2/projects/cloud/{project}/draft").json()
    assert complete["draft"] is None and complete["editable"] is False
    # A complete saved project is never replaced by the input of a browser.
    assert send(client, project, "Synthetic complete input", revision=digest, draft=draft("Synthetic complete input")).status_code == 409


def test_a_project_is_removed_once_and_only_from_the_site_itself(site):
    client, _, _ = site
    project = uuid4()
    send(client, project, draft=draft())
    path = f"/api/v2/projects/cloud/{project}"
    assert client.delete(path, headers={"origin": "https://wrong.invalid"}).status_code == 403
    assert client.delete(path).status_code == 200
    assert client.delete(path).status_code == 404 == client.get(path + "/draft").status_code


def test_the_draft_is_what_the_desktop_reads(site, tmp_path):
    client, files, owner = site
    project = uuid4()
    send(client, project, draft=draft())
    with zipfile.ZipFile(files.root / f"{files.heads[owner, project]}.zip") as archive:
        row = json.loads(archive.read("records/project_working_draft.jsonl"))
        meta = json.loads(archive.read("project.json"))
    assert row["revision"] == 1 and row["saved_at"] == meta["createdAt"] and json.loads(row["draft_json"]) == draft()


@pytest.mark.skipif(os.getenv("YHC_PRODUCT_COMMERCE_PG") != "1", reason="owned disposable database opt-in")
def test_a_removed_project_no_longer_counts_and_its_files_may_go(owned_database):
    async def run():
        async with fixture_admin(owned_database) as db:
            await add_account_access(db)
            free, oem = await seed_account(db), await seed_account(db)
        relay = TemporaryRelay(repositories(owned_database)[0].database_url)
        files = CloudProjectRepository(relay.url if hasattr(relay, "url") else repositories(owned_database)[0].database_url, "/tmp")

        async def call(name, *args):
            async with relay.connection() as db:
                value = await db.fetchval(f"SELECT public.{name}({','.join(f'${n}' for n in range(1, len(args) + 1))})", *args)
                return json.loads(value) if isinstance(value, str) else value

        async def admin(query, *args):
            async with fixture_admin(owned_database) as db:
                return await db.fetchval(query, *args)

        one, two = uuid4(), uuid4()
        await call("cloud_project_save", free, one, "a" * 64, 10, "H5", None)
        await call("cloud_project_save", free, one, "b" * 64, 10, "H5", "a" * 64)
        await call("cloud_project_save", free, two, "c" * 64, 10, "H5", None)
        assert not await files.remove(oem, one)
        assert await files.remove(free, one) and not await files.remove(free, one)
        state = await call("cloud_project_upload_state", free)
        assert state["used"] == 1 and state["uploadedProjectIds"] == [str(two)]
        assert [row["local_project_id"] for row in await relay.heads(free)] == [str(two)]
        assert set((await call("cloud_temporary_purge", free, one))["packages"]) == {"a" * 64, "b" * 64}
        # Projects without a time limit end the same way.
        await call("cloud_project_save", oem, one, "e" * 64, 10, "DESKTOP", None)
        await admin("DELETE FROM public.cloud_temporary_version WHERE owner_user_id=$1", oem)
        assert await files.remove(oem, one)
        assert (await call("cloud_project_upload_state", oem))["used"] == 0
        assert (await call("cloud_temporary_purge", oem, one))["packages"] == ["e" * 64]
        # The computer may upload its project again.
        assert (await call("cloud_project_save", oem, one, "f" * 64, 10, "DESKTOP", None))["used"] == 1
    asyncio.run(run())


def test_listing_projects_never_holds_one_connection_while_waiting_for_another(monkeypatch):
    """Eight people opening their list at once used up the pool this way, and everybody waited ten seconds."""
    held = 0

    async def connect(_url, **_options):
        nonlocal held
        held += 1

        async def close():
            nonlocal held
            held -= 1

        async def fetchval(*_arguments, **_options):
            return json.dumps({'used': 1})
        return SimpleNamespace(fetchval=fetchval, close=close)

    async def state(_owner):
        assert held == 0
        return {'temporaryProjects': []}

    monkeypatch.setattr(cloud_project, 'pooled_connect', connect)
    repository = CloudProjectRepository('postgresql://unused', Path('/tmp'), SimpleNamespace(state=state))
    assert asyncio.run(repository.state(uuid4())) == {'used': 1, 'temporaryProjects': []}
    assert held == 0
