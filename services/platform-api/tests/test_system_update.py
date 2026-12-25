from datetime import datetime, timedelta, timezone
import json

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from yhcpower_platform.admin_staff.policy import Person, change, refusal
from yhcpower_platform.system_update import create_system_update_router

URL = "/api/v2/admin/system-update"
OWNER = Person("1", "负责人", owner=True)


def client(folder, person=OWNER):
    app = FastAPI()

    @app.middleware("http")
    async def signed_in(request, call_next):
        request.state.admin_person = person
        return await call_next(request)
    app.include_router(create_system_update_router(str(folder) if folder else None))
    return TestClient(app)


def report(folder, age=0, **extra):
    (folder / "requests").mkdir(exist_ok=True)
    seen = (datetime.now(timezone.utc) - timedelta(seconds=age)).strftime("%Y-%m-%dT%H:%M:%SZ")
    (folder / "status.json").write_text(json.dumps({"agentAt": seen, "job": None, "available": {"release": "bbbbbbb"}, "previous": {"release": "ccccccc"}, **extra}))


def test_an_offered_version_is_requested_once(tmp_path):
    report(tmp_path)
    page = client(tmp_path)
    assert page.get(URL).json()["state"] == "READY"
    assert page.post(URL + "/update", json={"release": "ddddddd"}).json()["detail"] == "UPDATE_CHOICE_CHANGED"
    assert page.post(URL + "/update", json={"release": "../../x"}).status_code == 422
    assert page.post(URL + "/update", json={"release": "bbbbbbb"}).json()["waiting"] is True
    files = list((tmp_path / "requests").iterdir())
    assert [file.name for file in files] == ["request.json"]
    written = json.loads(files[0].read_text())
    assert (written["action"], written["release"], written["by"]) == ("update", "bbbbbbb", "负责人")
    assert page.post(URL + "/rollback", json={"release": "ccccccc"}).json()["detail"] == "UPDATE_IN_PROGRESS"


@pytest.mark.parametrize("age,job,state", [(200, None, "SILENT"), (200, {"state": "RUNNING"}, "READY"), (700, {"state": "RUNNING"}, "SILENT")])
def test_a_silent_updater_is_noticed(tmp_path, age, job, state):
    report(tmp_path, age, job=job)
    assert client(tmp_path).get(URL).json()["state"] == state


def test_a_line_is_chosen(tmp_path):
    report(tmp_path)
    page = client(tmp_path)
    assert page.post(URL + "/route", json={"route": "https://elsewhere"}).status_code == 422
    assert page.post(URL + "/route", json={"route": "gitee"}).json()["waiting"] is True
    assert json.loads((tmp_path / "requests/request.json").read_text())["route"] == "gitee"


def test_without_an_updater_nothing_can_be_requested(tmp_path):
    for folder in (None, tmp_path):
        assert client(folder).get(URL).json() == {"state": "MISSING"}
        assert client(folder).post(URL + "/check").status_code == 503


def test_only_the_signed_in_owner_and_with_a_line_in_the_log(tmp_path):
    report(tmp_path)
    assert client(tmp_path, None).get(URL).status_code == 401
    staff = Person("2", "小王", roles=("DATA", "RULES", "PRODUCTS", "CONTENT", "OPERATIONS"))
    assert refusal(staff, "GET", URL) == refusal(staff, "POST", URL + "/update") == "ADMIN_OWNER_REQUIRED"
    assert change("POST", URL + "/update")[:2] == ("系统更新", "更新系统")
    assert change("POST", URL + "/rollback")[:2] == ("系统更新", "回退")
