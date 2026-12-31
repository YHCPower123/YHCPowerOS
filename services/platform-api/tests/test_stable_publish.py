"""发布到正式服: what the button allows, against a stand-in for GitHub."""
import json

import httpx
import pytest

from test_system_update import OWNER, URL, report
from fastapi import FastAPI
from fastapi.testclient import TestClient
from yhcpower_platform import stable_publish
from yhcpower_platform.admin_staff.policy import change
from yhcpower_platform.site_config import Store
from yhcpower_platform.system_update import create_system_update_router

TOKEN = "github_pat_" + "A" * 60
CURRENT = {"release": "aaaaaaa", "version": "0.2.36", "builtAt": "2026-12-27T15:00:00Z"}
READY = {"channel": "testing", "current": CURRENT, "available": None, "desktop": {"loaded": {"version": "0.2.36", "release": "ddddddd"}, "available": None, "job": None}}


class GitHub:
    def __init__(self):
        self.stable = {"version": "0.2.35", "release": "ccccccc", "builtAt": "2026-12-27T11:00:00Z", "publishedAt": "2026-12-27T13:00:00Z"}
        self.runs, self.builds, self.steps, self.sent, self.status = [], [], [], [], 204
        self.kept = ["0.2.37 eeeeeee", "0.2.36 ddddddd"]

    def __call__(self, request):
        path = request.url.path
        assert request.headers["Authorization"] == "Bearer " + TOKEN and request.url.host == "api.github.com"
        if request.method == "POST":
            body = json.loads(request.content)
            self.sent.append(body)
            if self.status == 204 and "inputs" in body:
                self.run(f"发布 {body['inputs']['version']} 到正式服（{body['inputs']['request']}）")
            return httpx.Response(self.status)
        if self.status == 401:
            return httpx.Response(401)
        if path.endswith("/contents/latest.json"):
            return httpx.Response(200, json=self.stable) if self.stable else httpx.Response(404)
        if path.endswith("/commits"):
            assert request.url.params["sha"] == "desktop-testing-kept"  # desktop-testing itself holds the newest version only
            return httpx.Response(200, json=[{"commit": {"message": title}} for title in self.kept])
        if path.endswith("/jobs"):
            return httpx.Response(200, json={"jobs": [{"steps": self.steps}]})
        return httpx.Response(200, json={"workflow_runs": self.builds if "publish-desktop" in path else self.runs})

    def run(self, title="发布 0.2.36 到正式服（x）", status="in_progress", conclusion=None):
        self.runs = [{"display_title": title, "created_at": "2026-12-27T16:00:00Z", "html_url": "https://github.com/x", "jobs_url": "https://api.github.com/jobs",
                      "status": status, "conclusion": conclusion}]


@pytest.fixture
def github(monkeypatch):
    monkeypatch.setattr(stable_publish.time, "sleep", lambda _: None)
    return GitHub()


@pytest.fixture
def site(tmp_path):
    (tmp_path / "config").mkdir()
    (tmp_path / "key").write_text("ab" * 32)
    report(tmp_path, **READY)
    environment = {"YHCPOWER_ENVIRONMENT": "staging", "YHCPOWER_PRODUCT_WEB_ORIGIN": "https://test.yhcpower.com",
                   "YHCPOWER_SITE_CONFIG_DIR": str(tmp_path / "config"), "YHCPOWER_SITE_CONFIG_KEY_FILE": str(tmp_path / "key")}
    Store.from_environment(environment).change(0, "publish", lambda _: {"token": TOKEN})
    return environment


def page(folder, environment, github):
    app = FastAPI()

    @app.middleware("http")
    async def owner(request, call_next):
        request.state.admin_person = OWNER
        return await call_next(request)
    app.include_router(create_system_update_router(str(folder), environment, httpx.MockTransport(github)))
    return TestClient(app)


def test_the_running_version_is_published_with_its_desktop_program(tmp_path, site, github):
    admin = page(tmp_path, site, github)
    shown = admin.get(URL + "/stable")
    assert shown.json()["blocked"] is None and shown.json()["stable"]["version"] == "0.2.35" and TOKEN not in shown.text
    assert admin.post(URL + "/stable", json={"release": "bbbbbbb"}).json()["detail"] == "PUBLISH_CHANGED" and github.sent == []
    answer = admin.post(URL + "/stable", json={"release": "aaaaaaa"}).json()
    assert (answer["run"]["state"], answer["blocked"]) == ("RUNNING", "RUNNING")
    sent = github.sent[0]
    assert sent["ref"] == "main" and {**sent["inputs"], "request": ""} == {"version": "0.2.36", "site": "aaaaaaa", "desktop": "ddddddd", "request": ""}
    assert admin.post(URL + "/stable", json={"release": "aaaaaaa"}).status_code == 409 and len(github.sent) == 1
    assert change("POST", URL + "/stable")[:2] == ("系统更新", "发布到正式服")


def test_a_version_that_left_the_record_is_not_offered(tmp_path, site, github):
    github.kept = ["0.2.37 eeeeeee"]
    admin = page(tmp_path, site, github)
    assert admin.get(URL + "/stable").json()["blocked"] == "DESKTOP_GONE"
    assert admin.post(URL + "/stable", json={"release": "aaaaaaa"}).status_code == 409 and github.sent == []


@pytest.mark.parametrize("extra,stable,build,reason", [
    ({"job": {"state": "RUNNING"}}, {}, None, "BUSY"),
    ({}, {"release": "aaaaaaa"}, None, "PUBLISHED"),
    ({}, {"builtAt": "2026-12-28T00:00:00Z"}, None, "OLDER"),
    ({"desktop": {"loaded": {"version": "0.2.35"}, "available": {"version": "0.2.36"}}}, {}, None, "DESKTOP_UNTRIED"),
    ({"desktop": {"loaded": None}}, {}, ("in_progress", None), "DESKTOP_BUILDING"),
    ({"desktop": {"loaded": None}}, {}, ("completed", "failure"), "DESKTOP_FAILED"),
    ({"desktop": {"loaded": None}}, {}, None, "DESKTOP_MISSING"),
])
def test_what_was_not_tried_cannot_be_published(tmp_path, site, github, extra, stable, build, reason):
    report(tmp_path, **{**READY, **extra})
    github.stable |= stable
    github.builds = [{"head_sha": "a" * 40, "status": build[0], "conclusion": build[1]}] if build else []
    admin = page(tmp_path, site, github)
    assert admin.get(URL + "/stable").json()["blocked"] == reason
    assert admin.post(URL + "/stable", json={"release": "aaaaaaa"}).status_code == 409 and github.sent == []


@pytest.mark.parametrize("status,conclusion,signed,state,step", [
    ("queued", None, None, "RUNNING", "START"), ("in_progress", None, "success", "RUNNING", "MIRROR"), ("completed", "success", "success", "DONE", None),
    ("completed", "failure", "success", "GITHUB_ONLY", None), ("completed", "failure", "failure", "FAILED", None)])
def test_the_result_is_shown(tmp_path, site, github, status, conclusion, signed, state, step):
    github.run(status=status, conclusion=conclusion)
    github.steps = [{"name": stable_publish.SIGN, "status": "completed", "conclusion": signed}] if signed else []
    run = page(tmp_path, site, github).get(URL + "/stable").json()["run"]
    assert (run["version"], run["state"], run["step"]) == ("0.2.36", state, step)


@pytest.mark.parametrize("change", [{"YHCPOWER_ENVIRONMENT": "production"}, {"YHCPOWER_PRODUCT_WEB_ORIGIN": "https://yhcpower.com.example.org"}])
def test_other_sites_have_nothing_of_it(tmp_path, site, github, change):
    admin = page(tmp_path, {**site, **change}, github)
    assert admin.get(URL + "/stable").json() == {"state": "OFF"}
    assert admin.post(URL + "/stable", json={"release": "aaaaaaa"}).status_code == 404


def test_a_token_is_needed_and_named_when_github_refuses_it(tmp_path, site, github):
    github.status = 401
    assert page(tmp_path, site, github).get(URL + "/stable").json()["detail"] == "PUBLISH_TOKEN"
    Store.from_environment(site).change(1, "publish", lambda _: None)
    assert page(tmp_path, site, github).get(URL + "/stable").json() == {"state": "NO_TOKEN"}


@pytest.mark.parametrize("status,result", [(422, "PUBLISH_OK"), (401, "PUBLISH_TOKEN"), (403, "PUBLISH_RIGHTS"), (404, "PUBLISH_RIGHTS"), (500, "PUBLISH_NO_ANSWER")])
def test_the_token_is_tried_without_starting_anything(github, status, result):
    github.status = status
    assert stable_publish.check(TOKEN, httpx.MockTransport(github)) == result
    assert github.sent == [{"ref": "no-such-branch"}]


def test_only_the_publishing_site_can_save_a_token(site):
    from test_site_config import admin, save
    good = admin(site)
    assert good.get("/api/v2/admin/system/site-config").json()["publisher"] is True
    assert save(good, "publish", {"token": "ghp_" + "A" * 36}, 1).status_code == 422
    answer = save(good, "publish", {"token": TOKEN}, 1)
    assert answer.status_code == 200 and TOKEN not in answer.text
    assert save(admin({**site, "YHCPOWER_ENVIRONMENT": "production"}), "publish", {"token": TOKEN}, 2).status_code == 404
