"""多端生成管理: the installer of this site is packed here and offered on its download page."""
import asyncio
import hashlib
from io import BytesIO
import json
from datetime import datetime, timezone
import time
import zlib
from zipfile import ZipFile

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
import pytest

from test_site_pages import CONTENT, ORIGIN, SIGNED_IN, Official, Accounts
from yhcpower_platform import client_programs, site_identity
from yhcpower_platform.admin_staff.policy import Person, change, refusal
from yhcpower_platform.client_programs import DOWNLOAD, PREFIX, DesktopPackages, create_client_download_router, create_client_programs_router
from yhcpower_platform.identity_oem.product_web_login import PREFIX as WEB, WebLogin
from yhcpower_platform.identity_oem.product_web_public import create_public_pages_router
from yhcpower_platform.site_brand import BRAND
from yhcpower_platform.system_settings.update_notice import UpdateNoticeService

OWNER = Person("1", "负责人", owner=True)


class Settings:
    def __init__(self, **content):
        self.value = {**content, "revision": 1}

    async def get(self):
        return dict(self.value)

    async def save(self, content, expected_revision, actor):
        assert actor == "1" and expected_revision == self.value["revision"]
        self.value = {**content, "revision": expected_revision + 1}
        return self.value


class Site:
    """The folders that the host and the program share, and both routers of the website."""

    def __init__(self, base, monkeypatch, environment="staging"):
        self.updater, self.desktop = base / "updater", base / "desktop"
        (self.updater / "requests").mkdir(parents=True)
        self.desktop.mkdir()
        monkeypatch.setattr(site_identity, "ORIGIN", ORIGIN)
        monkeypatch.setattr(client_programs, "FOLLOW_SECONDS", 0.01)
        monkeypatch.setattr(BRAND, "name", None)
        monkeypatch.setattr(BRAND, "logo", None)
        self.settings, self.packages = Settings(**CONTENT), DesktopPackages(self.desktop)
        app, web = FastAPI(), WebLogin(Official(), Accounts(), ORIGIN)

        @app.middleware("http")
        async def signed_in(request, call_next):
            request.state.admin_person = OWNER
            return await call_next(request)
        app.include_router(create_client_programs_router(str(self.updater), str(self.desktop), environment, self.settings, background=True,
                                                          holdings=self.holdings))
        app.include_router(create_client_download_router(self.packages))
        app.include_router(web.router())
        app.include_router(create_public_pages_router(web, self.settings, None, self.packages))
        self.client = TestClient(app, base_url=ORIGIN)

    async def holdings(self):
        return [{"code": "CN", "name": "中国", "supported": True, "province": True, "all": False},
                {"code": "VN", "name": "越南", "supported": True, "province": False, "all": False}]

    def report(self, current=None, **desktop):
        status = {"agentAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "job": None, "desktop": desktop, "current": {"release": "c" * 7, "version": current}}
        (self.updater / "status.json").write_text(json.dumps(status))

    def program(self, version="1.2.3", release="a" * 7, damaged=False):
        folder = self.updater / "desktop"
        (folder / "program/resources").mkdir(parents=True, exist_ok=True)
        files = {"YHCPowerOS.exe": b"program" + version.encode(), "resources/model.bin": b"x" * 3000}
        (folder / "manifest.txt").write_bytes("".join(f"{hashlib.sha256(data).hexdigest()}\t{len(data)}\t{name}\r\n" for name, data in files.items()).encode())
        (folder / "program/YHCPowerOS.exe").write_bytes(files["YHCPowerOS.exe"])
        for index in range(3):
            (folder / f"program/resources/model.bin.part0{index}").write_bytes(b"x" * (999 if damaged and index == 2 else 1000))
        (folder / "installer.exe").write_bytes(b"installer")
        (folder / "readme.txt").write_text("先看这里")
        Image.new("RGBA", (64, 64), "red").save(folder / "icon.ico")
        (folder / "latest.json").write_text(json.dumps({"version": version, "release": release, "builtAt": "2026-12-25T00:00:00Z", "sizeBytes": 3000}))

    def view(self):
        return self.client.get(PREFIX).json()

    def generate(self, **options):
        with self.client as client:  # keeps one event loop, as a running server does
            assert client.post(PREFIX + "/desktop/generate", json=options or None).status_code == 200
            return self.finished(client)

    def finished(self, client):
        for _ in range(200):
            value = client.get(PREFIX).json()
            if value["desktop"]["job"]["state"] != "RUNNING":
                return value["desktop"]
            time.sleep(.02)
        raise AssertionError("still running")


@pytest.fixture
def site(tmp_path, monkeypatch):
    return Site(tmp_path, monkeypatch)


def test_the_package_carries_the_address_name_and_logo_of_this_site(site, monkeypatch):
    site.report()
    site.program()
    monkeypatch.setattr(BRAND, "name", "晴天能源")
    package = site.generate()["package"]
    assert (package["version"], package["name"], package["fileName"]) == ("1.2.3", "晴天能源", "晴天能源-桌面版-1.2.03.zip")
    link = site.client.post(f"{PREFIX}/desktop/packages/{package['id']}/link").json()["url"]
    assert link.startswith(f"{ORIGIN}/api/")  # the gateway answers 404 for addresses it does not know
    assert site.client.get(link.replace("trial=1", "trial=0")).status_code == 404
    content = site.client.get(link).content
    assert (len(content), hashlib.sha256(content).hexdigest()) == (package["sizeBytes"], package["sha256"])
    outer = ZipFile(BytesIO(content))
    assert outer.namelist() == ["双击绿色安装.exe", "安装前阅读.txt", "程序压缩包.zip"] and outer.testzip() is None
    inner = ZipFile(BytesIO(outer.read("程序压缩包.zip")))
    assert inner.testzip() is None and inner.read("resources/model.bin") == b"x" * 3000
    assert json.loads(inner.read(".oem/site.json")) == {"schemaVersion": 1, "origin": ORIGIN, "environment": "staging", "name": "晴天能源"}
    assert Image.open(BytesIO(inner.read(".oem/logo.png"))).format == "PNG"
    assert site.view()["desktop"]["outdated"] is None
    monkeypatch.setattr(BRAND, "name", "新名称")
    assert site.view()["desktop"]["outdated"] == "BRAND"


def test_a_newer_program_is_fetched_first(site):
    site.program()
    site.report(available={"version": "1.3.0", "release": "b" * 7, "builtAt": "", "sizeBytes": 1})
    with site.client as client:
        assert client.post(PREFIX + "/desktop/generate").json()["desktop"]["job"]["step"] == "DOWNLOAD"
        assert client.post(PREFIX + "/desktop/generate").json()["detail"] == "DESKTOP_JOB_RUNNING"
        request = json.loads((site.updater / "requests/request.json").read_text())
        assert (request["action"], request["release"]) == ("desktop", "b" * 7)
        site.program("1.3.0", "b" * 7)
        site.report(available=None, job={"id": request["id"], "state": "DONE"})
        assert site.finished(client)["package"]["version"] == "1.3.0"


def test_failures_are_told_and_leave_nothing_behind(site):
    site.report()
    assert site.client.post(PREFIX + "/desktop/generate").json()["detail"] == "DESKTOP_PROGRAM_MISSING"
    site.program(damaged=True)
    result = site.generate()
    assert (result["job"]["state"], result["job"]["message"], result["package"]) == ("FAILED", "DESKTOP_PROGRAM_DAMAGED", None)
    assert [file.name for file in site.desktop.iterdir()] == ["state.json"]


def test_publishing_and_going_back(site):
    site.report()
    site.program()
    first = site.generate()["package"]
    assert "服务器下载" not in site.client.get("/download").text
    assert site.client.get(WEB + "/download", headers=SIGNED_IN).status_code == 404
    value = site.client.post(f"{PREFIX}/desktop/packages/{first['id']}/publish").json()["desktop"]
    assert value["published"]["id"] == first["id"]
    assert [site.settings.value[key] for key in ("version", "sizeBytes", "sha256")] == [first[key] for key in ("version", "sizeBytes", "sha256")]
    assert site.settings.value["channels"] == CONTENT["channels"]
    assert "服务器下载" in site.client.get("/download").text
    assert site.client.get(WEB + "/download").status_code == 401
    link = site.client.get(WEB + "/download", headers=SIGNED_IN).json()["url"]
    assert hashlib.sha256(site.client.get(link).content).hexdigest() == first["sha256"]
    assert site.client.get(link[:-1] + ("0" if link[-1] != "0" else "1")).status_code == 404
    assert site.client.get(link.replace("until=", "until=9")).status_code == 404

    site.program("1.3.0", "b" * 7)
    second = site.generate()["package"]
    site.client.post(f"{PREFIX}/desktop/packages/{second['id']}/publish")
    assert site.client.get(link).status_code == 404  # no longer offered
    back = site.client.post(PREFIX + "/desktop/withdraw").json()["desktop"]
    assert back["published"]["id"] == first["id"] and site.settings.value["version"] == "1.2.3"
    assert site.client.post(PREFIX + "/desktop/withdraw").json()["desktop"]["published"] is None
    assert site.settings.value["version"] == CONTENT["version"] and "服务器下载" not in site.client.get("/download").text
    assert site.client.post(PREFIX + "/desktop/withdraw").status_code == 409
    assert len(list(site.desktop.glob("*.zip"))) == 1


def test_the_desktop_announces_a_version_that_only_this_server_offers(site):
    downloads = Settings(**{**CONTENT, "channels": []})
    notice = UpdateNoticeService(Settings(enabled=True, version="", notes=""), downloads, site.packages)
    assert asyncio.run(notice.current()) == {"notice": None}
    site.report()
    site.program()
    package = site.generate()["package"]
    site.client.post(f"{PREFIX}/desktop/packages/{package['id']}/publish")
    assert asyncio.run(notice.current())["notice"]["version"] == CONTENT["version"]


def test_elsewhere_nothing_is_packed_and_only_the_owner_may(tmp_path, monkeypatch):
    site = Site(tmp_path, monkeypatch, "dev")
    site.program()
    assert site.client.post(PREFIX + "/desktop/generate").status_code == 503
    client = FastAPI()
    client.include_router(create_client_download_router(DesktopPackages(None)))
    assert TestClient(client).get(DOWNLOAD + "x?until=1&key=1").status_code == 404
    staff = Person("2", "小王", roles=("DATA", "RULES", "PRODUCTS", "CONTENT", "OPERATIONS"))
    assert refusal(staff, "GET", PREFIX) == refusal(staff, "POST", PREFIX + "/desktop/generate") == "ADMIN_OWNER_REQUIRED"
    assert change("POST", PREFIX + "/desktop/generate")[:2] == ("多端生成管理", "生成安装包")


def test_newer_versions_reach_the_download_page_by_themselves(site, monkeypatch):
    monkeypatch.setattr(client_programs, "AUTOMATIC_SECONDS", .02)
    site.report(current="1.2.3")
    site.program()
    assert site.view()["desktop"]["automatic"] == "WAITING"
    first = site.generate()["package"]
    publish = lambda client, row: client.post(f"{PREFIX}/desktop/packages/{row['id']}/publish").json()["desktop"]

    def settled(client, version):
        for _ in range(150):
            value = client.get(PREFIX).json()["desktop"]
            if (value["published"] or {}).get("version") == version:
                return value
            time.sleep(.02)
        raise AssertionError(value)
    with site.client as client:
        site.program("1.3.0", "b" * 7)
        time.sleep(.2)
        assert client.get(PREFIX).json()["desktop"]["package"]["id"] == first["id"]  # nobody has published one yet
        assert publish(client, first)["automatic"] == "ON"
        time.sleep(.2)
        assert client.get(PREFIX).json()["desktop"]["published"]["id"] == first["id"]  # the website itself is older
        site.report(current="1.3.0")
        assert settled(client, "1.3.0")["previous"]["id"] == first["id"]
        assert site.settings.value["version"] == "1.3.0"
        # What the owner takes back stays away until the next publication by hand.
        assert client.post(PREFIX + "/desktop/withdraw").json()["desktop"]["automatic"] == "WAITING"
        time.sleep(.2)
        value = client.get(PREFIX).json()["desktop"]
        assert value["published"]["id"] == first["id"]
        assert publish(client, value["package"])["automatic"] == "ON"
        assert client.post(PREFIX + "/desktop/automatic/off").json()["desktop"]["automatic"] == "OFF"
        site.program("1.4.0", "d" * 7)
        site.report(current="1.4.0")
        time.sleep(.2)
        assert client.get(PREFIX).json()["desktop"]["published"]["version"] == "1.3.0"
        client.post(PREFIX + "/desktop/automatic/on")
        settled(client, "1.4.0")


def test_the_owner_chooses_data_and_simulator_from_what_this_site_has(site, monkeypatch, tmp_path):
    site.report()
    site.program("0.1.98")
    generate = lambda **options: site.client.post(PREFIX + "/desktop/generate", json=options)
    assert [row["code"] for row in site.view()["desktop"]["countries"]] == ["CN", "VN"]
    for options in ({"data": "ALL", "countries": ["CN"]}, {"data": "PROVINCE", "countries": ["CN", "VN"]}, {"data": "PROVINCE"}):
        assert generate(**options).json()["detail"] == "DESKTOP_DATA_MISSING"
    assert generate(simulator=True).json()["detail"] == "DESKTOP_SAMPLE_MISSING"
    assert generate(language="en").status_code == 422
    assert site.client.put(PREFIX + "/desktop/sample/reference.gz", content=b"other").json()["detail"] == "DESKTOP_SAMPLE_INVALID"
    assert site.client.put(PREFIX + "/desktop/sample/other.gz", content=b"x").status_code == 422
    monkeypatch.setattr(client_programs, "SAMPLE", {name: hashlib.sha256(name.encode()).hexdigest() for name in client_programs.SAMPLE})
    for name in client_programs.SAMPLE:
        value = site.client.put(f"{PREFIX}/desktop/sample/{name}", content=name.encode()).json()
    assert value["desktop"]["sampleReady"] is True

    (tmp_path / "prices.json").write_text("prices")

    async def exported(work, options):
        assert (options.data, options.countries) == ("PROVINCE", ["CN"])
        return {"catalog/tariff/CN/prices.json": tmp_path / "prices.json"}
    monkeypatch.setattr(client_programs.DesktopWork, "_data", exported)
    options = {"data": "PROVINCE", "countries": ["CN"], "language": "zh-CN", "simulator": True}
    assert site.generate(**options)["job"]["message"] == "DESKTOP_PROGRAM_TOO_OLD"
    site.program("0.1.99", "b" * 7)
    result = site.generate(**options)
    assert result["options"] == options and {key: result["package"][key] for key in options} == options
    link = site.client.post(f"{PREFIX}/desktop/packages/{result['package']['id']}/link").json()["url"]
    inner = ZipFile(BytesIO(ZipFile(BytesIO(site.client.get(link).content)).read("程序压缩包.zip")))
    listed = [line.split("\t") for line in inner.read(".oem/data.txt").decode().splitlines()]
    assert {name for _, _, name in listed} == {"site-data/catalog/tariff/CN/prices.json", "site-data/energy-sample/public-4.dat.gz", "site-data/energy-sample/reference.gz"}
    for sha, size, name in listed:
        content = inner.read(name)
        assert (hashlib.sha256(content).hexdigest(), len(content)) == (sha, int(size))
    assert site.generate()["package"]["data"] == "PROVINCE"  # the last choice stays, also for renewals


def test_installed_programs_get_the_published_files_one_by_one(site):
    update = client_programs.UPDATE
    site.report()
    site.program()
    package = site.generate()["package"]
    assert site.client.get(update).json() == {"version": None, "files": []}  # nobody has tried it yet
    site.client.post(f"{PREFIX}/desktop/packages/{package['id']}/publish")
    offered = site.client.get(update).json()
    assert offered["version"] == "1.2.3" and offered["files"][0]["name"] == "installer.exe"
    assert {row["name"] for row in offered["files"]} == {"installer.exe", "YHCPowerOS.exe", "resources/model.bin", "SHA256SUMS.txt", ".oem/site.json", ".oem/logo.png"}
    for row in offered["files"]:
        assert "start" not in row
        answer = site.client.get(f"{update}/{row['sha256']}")
        rest = site.client.get(f"{update}/{row['sha256']}", headers={"Range": "bytes=1-"})
        assert answer.status_code == 200 and len(answer.content) == row["packedBytes"] == int(answer.headers["content-length"])
        assert rest.status_code == 206 and rest.content == answer.content[1:]
        assert rest.headers["content-range"] == f"bytes 1-{row['packedBytes'] - 1}/{row['packedBytes']}"
        content = zlib.decompress(answer.content, -15) if row["packed"] else answer.content
        assert (hashlib.sha256(content).hexdigest(), len(content)) == (row["sha256"], row["sizeBytes"])
    assert site.client.get(f"{update}/{'0' * 64}").status_code == 404
    site.client.post(PREFIX + "/desktop/withdraw")
    assert site.client.get(update).json()["version"] is None
    assert site.client.get(f"{update}/{offered['files'][0]['sha256']}").status_code == 404


def test_versions_are_shown_with_two_digits_and_stay_plain_for_the_programs():
    from yhcpower_platform.system_settings.downloads import DownloadSettings, HOSTS
    from yhcpower_platform.version_text import shown
    assert [shown(text) for text in ("0.2.2", "0.1.99", "1.0.0", "")] == ["0.2.02", "0.1.99", "1.0.00", ""]
    channels = [{"id": name, "url": "", "code": "", "enabled": False} for name in HOSTS]
    typed = {text: DownloadSettings(version=text, sizeBytes=0, sha256="", serverUrl="", channels=channels).version for text in ("0.2.02", "1.0.00", "0.2.10", "")}
    assert typed == {"0.2.02": "0.2.2", "1.0.00": "1.0.0", "0.2.10": "0.2.10", "": ""}
