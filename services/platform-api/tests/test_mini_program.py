"""多端生成管理: the mini program of this site, as a project and uploaded with WeChat's tool."""
from base64 import b64encode
import hashlib
from io import BytesIO
import json
import tarfile
import time
from zipfile import ZipFile

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI
from fastapi.testclient import TestClient
import httpx
import pytest

from test_site_pages import Store as Downloads
from yhcpower_platform import mini_program, site_identity
from yhcpower_platform.admin_staff.policy import Person
from yhcpower_platform.client_programs import PREFIX, create_client_programs_router
from yhcpower_platform.site_brand import BRAND
from yhcpower_platform.site_config import Store, clean

ORIGIN, APP = "https://sun.example", "wx00000000000000aa"
# In place of WeChat's tool: a program that writes down what it was given.
NODE = """#!/bin/sh
cat > "{seen}/job.json"; env > "{seen}/env"; cp -r project "{seen}/project"; cat "{seen}/answer" > "$2"
"""


@pytest.fixture
def site(tmp_path, monkeypatch):
    class Site:
        folder, seen = tmp_path / "mini", tmp_path / "seen"

        def client(self, environment="production"):
            app = FastAPI()

            @app.middleware("http")
            async def signed_in(request, call_next):
                request.state.admin_person = Person("1", "负责人", owner=True)
                return await call_next(request)
            app.include_router(create_client_programs_router(None, None, environment, Downloads(), mini_folder=str(self.folder)))
            return TestClient(app, base_url=ORIGIN)

        def key(self, **more):
            private = rsa.generate_private_key(65537, 2048).private_bytes(
                serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL, serialization.NoEncryption()).decode()
            store = Store.from_environment()
            store.change(store.read()[0], "miniUpload", lambda before: clean("miniUpload", {"privateKey": private, **more}, before))
            return store.read()[1]["miniUpload"]["privateKey"]

        def finished(self, client):
            for _ in range(1500):
                view = client.get(PREFIX).json()["mini"]
                if view["job"]["state"] != "RUNNING":
                    return view
                time.sleep(0.02)
            raise AssertionError("still running")

    site = Site()
    site.folder.mkdir(), site.seen.mkdir()
    (tmp_path / "config.key").write_text("ab" * 32)
    (tmp_path / "config").mkdir()
    (tmp_path / "manifest.json").write_text(json.dumps({"applicationVersion": "1.2.3"}))
    for name, value in {"YHCPOWER_SITE_CONFIG_DIR": tmp_path / "config", "YHCPOWER_SITE_CONFIG_KEY_FILE": tmp_path / "config.key",
                        "YHCPOWER_VERSION_MANIFEST": tmp_path / "manifest.json", "YHCPOWER_MINI_APP_ID": APP, "DATABASE_URL": "secret"}.items():
        monkeypatch.setenv(name, str(value))
    monkeypatch.setattr(site_identity, "ORIGIN", ORIGIN)
    monkeypatch.setattr(BRAND, "name", "晴天{{能源}}")

    # A registry with one package; the first address answers with something else.
    data = BytesIO()
    with tarfile.open(fileobj=data, mode="w:gz") as archive:
        for name, content in {"package/bin/node": NODE.replace("{seen}", str(site.seen)).encode(), "package/../../out.js": b"x", "package/README.md": b"x"}.items():
            entry = tarfile.TarInfo(name)
            entry.size = len(content)
            archive.addfile(entry, BytesIO(content))
    listed = tmp_path / "listed"
    listed.mkdir()
    sha = b64encode(hashlib.sha512(data.getvalue()).digest()).decode()
    (listed / "packages.txt").write_text(f"node_modules/node-linux-x64\tnode.tgz\t{sha}\n")
    monkeypatch.setattr(mini_program, "TOOL", listed)
    site.registry = {"registry.npmmirror.com": b"changed", "registry.npmjs.org": data.getvalue()}
    site.asked = []

    def answer(request):
        site.asked.append(request.url.host)
        return httpx.Response(200, content=site.registry[request.url.host])
    client = httpx.Client
    monkeypatch.setattr(mini_program.httpx, "Client", lambda **options: client(transport=httpx.MockTransport(answer)))
    return site


def project(client):
    answer = client.get(PREFIX + "/mini/project")
    assert answer.status_code == 200
    with ZipFile(BytesIO(answer.content)) as archive:
        return {name: archive.read(name).decode("utf-8-sig") for name in archive.namelist()}


def test_the_project_belongs_to_this_site(site):
    files = project(site.client())
    assert json.loads(files["src/site.js"].removeprefix("module.exports=").rstrip(";\n")) == {
        "appId": APP, "officialAppId": "", "origin": ORIGIN, "testOrigin": ""}
    config = json.loads(files["project.config.json"])
    assert config["appid"] == APP and config["projectname"] == "晴天能源" and config["miniprogramRoot"] == "src/"
    assert json.loads(files["src/app.json"])["window"]["navigationBarTitleText"] == "晴天能源"
    program = "".join(text for name, text in files.items() if name.startswith("src/"))
    assert "源和储" not in program and "yhcpower.com" not in program and "欢迎使用晴天能源" in program
    assert ORIGIN in files["使用说明.txt"]


def test_a_test_site_only_makes_a_trial_version(site):
    client = site.client("staging")
    text = project(client)["src/site.js"]
    assert '"origin": ""' in text and f'"testOrigin": "{ORIGIN}"' in text
    assert client.get(PREFIX).json()["mini"]["trialOnly"] is True


def test_the_trial_version_of_a_public_site_can_belong_to_its_test_site(site, monkeypatch):
    client, other = site.client(), "https://test.sun.example"
    before = client.get(PREFIX).json()["mini"]
    assert (before["testOrigin"], before["trialCodesConflict"]) == (None, False)
    site.key(testOrigin=other + "/")
    files = project(client)
    assert json.loads(files["src/site.js"].removeprefix("module.exports=").rstrip(";\n")) == {
        "appId": APP, "officialAppId": "", "origin": ORIGIN, "testOrigin": other}
    assert f"{ORIGIN}\n{other}" in files["使用说明.txt"]
    monkeypatch.setenv("YHCPOWER_MINI_TRIAL_CODES", "1")
    after = client.get(PREFIX).json()["mini"]
    assert (after["testOrigin"], after["trialCodesConflict"]) == (other, True)
    # A test site keeps to itself.
    text = project(site.client("staging"))["src/site.js"]
    assert '"origin": ""' in text and f'"testOrigin": "{ORIGIN}"' in text and other not in text


def test_uploads_with_the_key_of_the_owner(site):
    with site.client() as client:
        assert client.post(PREFIX + "/mini/upload").json() == {"detail": "MINI_UPLOAD_KEY_MISSING"}
        key = site.key()
        (site.seen / "answer").write_text('{"uploaded":true}')
        assert client.post(PREFIX + "/mini/upload").status_code == 200
        view = site.finished(client)
        assert view["job"]["state"] == "DONE" and view["uploaded"]["version"] == "1.2.3" and view["changed"] is False
        job = json.loads((site.seen / "job.json").read_text())
        assert (job["appId"], job["privateKey"], job["version"]) == (APP, key, "1.2.3")
        assert job["description"].startswith("1.2.3 更新：")
        assert (site.seen / "project/src/app.json").is_file()
        assert "DATABASE_URL" not in (site.seen / "env").read_text()
        assert site.asked == ["registry.npmmirror.com", "registry.npmjs.org"]
        assert sorted(path.name for path in site.folder.rglob("*") if path.is_file())[1:] == ["node", "uploaded.json"]
        assert key not in client.get(PREFIX).text

        store = Store.from_environment()
        for address, changed in (("https://test.sun.example", True), ("", False)):
            store.change(store.read()[0], "miniUpload", lambda before: clean("miniUpload", {"testOrigin": address}, before))
            assert client.get(PREFIX).json()["mini"]["changed"] is changed
        BRAND.name = "别的名称"
        assert client.get(PREFIX).json()["mini"]["changed"] is True
        # The tool stays; WeChat's refusal is said in words.
        (site.seen / "answer").write_text(json.dumps({"uploaded": False, "message": "Error: errCode: -10008; errMsg: invalid ip: 203.0.113.9, reference: https://x"}))
        import shutil
        shutil.rmtree(site.seen / "project")
        client.post(PREFIX + "/mini/upload")
        view = site.finished(client)
        assert "把 203.0.113.9 加入 IP 白名单" in view["job"]["message"] and view["uploaded"]["version"] == "1.2.3"
        assert len(site.asked) == 2


def test_the_description_tells_what_changed_since_the_last_upload(tmp_path, monkeypatch):
    monkeypatch.setattr(BRAND, "name", "晴天")
    (tmp_path / mini_program.CHANGES).write_text("说明\n\n## 1.3.0\n还没有发布\n\n## 1.2.0\n欢迎来到源和储\n电价更清楚\n\n## 1.1.10\n可以搜索\n\n## 1.0.0\n第一版\n", "utf-8")
    say = lambda before: mini_program.description(tmp_path, "1.2.5", before)
    assert say(None) == "1.2.5 更新：1. 欢迎来到晴天；2. 电价更清楚；3. 可以搜索；4. 第一版"
    assert say("1.1.9") == "1.2.5 更新：1. 欢迎来到晴天；2. 电价更清楚；3. 可以搜索"
    assert say("1.2.4") == "1.2.5，小程序内容与 1.2.0 相同：1. 欢迎来到晴天；2. 电价更清楚"


def test_the_shipped_list_of_changes_fits():
    listed = mini_program.changes(mini_program.source())
    assert listed and all(rows and all(len(row) <= 40 for row in rows) for _, rows in listed)


def test_a_changed_package_is_not_used(site):
    site.key()
    site.registry["registry.npmjs.org"] = b"changed too"
    with site.client() as client:
        client.post(PREFIX + "/mini/upload")
        assert site.finished(client)["job"]["message"] == "MINI_TOOL_NOT_FETCHED"
    assert list(site.folder.iterdir()) == []


def test_without_its_own_app_id_there_is_nothing_to_make(site, monkeypatch):
    monkeypatch.delenv("YHCPOWER_MINI_APP_ID")
    client = site.client()
    assert client.get(PREFIX + "/mini/project").json() == {"detail": "MINI_APP_ID_MISSING"}
    assert client.get(PREFIX).json()["mini"]["appId"] is None


@pytest.mark.parametrize("message,words", [("getaddrinfo ENOTFOUND servicewechat.com", "MINI_WECHAT_NOT_REACHED"),
                                           ('{"errCode":-1,"errMsg":"签名错误"}', "微信的说明：签名错误"), ("odd", "核对上传密钥")])
def test_reasons(message, words):
    assert words in mini_program.explain(message)
