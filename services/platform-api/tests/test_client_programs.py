"""多端生成管理: the installer of this site is packed here and offered on its download page."""
import asyncio
import base64
import hashlib
from io import BytesIO
import json
from datetime import datetime, timezone
import time
import zlib
from zipfile import ZipFile

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from PIL import Image
import pytest

from test_site_pages import CONTENT, ORIGIN, SIGNED_IN, Official, Accounts
from yhcpower_platform import client_programs, site_identity
from yhcpower_platform.admin_staff.policy import Person, change, refusal
from yhcpower_platform.client_programs import DOWNLOAD, PREFIX, DesktopPackages, create_client_download_router, create_client_programs_router
from yhcpower_platform.desktop_package import STARTER_ROOM
from yhcpower_platform.download_limits import DownloadLimits
from yhcpower_platform.identity_oem.product_oem_brand import PackageSigner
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
        app.include_router(create_public_pages_router(web, self.settings, None, self.packages, DownloadLimits(self.desktop)))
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
        for _ in range(1500):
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
    assert (package["version"], package["name"], package["fileName"]) == ("1.2.3", "晴天能源", "晴天能源-桌面版-1.2.3.zip")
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
    assert "备用下载" not in site.client.get("/download").text
    assert site.client.get(WEB + "/download", headers=SIGNED_IN).status_code == 404
    value = site.client.post(f"{PREFIX}/desktop/packages/{first['id']}/publish").json()["desktop"]
    assert value["published"]["id"] == first["id"]
    assert [site.settings.value[key] for key in ("version", "sizeBytes", "sha256")] == [first[key] for key in ("version", "sizeBytes", "sha256")]
    assert site.settings.value["channels"] == [{**channel, "version": CONTENT["version"]} for channel in CONTENT["channels"]]
    assert "备用下载" in site.client.get("/download").text
    assert site.client.get(WEB + "/download").status_code == 401
    link = site.client.post(WEB + "/download", headers=SIGNED_IN).json()["url"]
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
    assert site.settings.value["version"] == CONTENT["version"] and "备用下载" not in site.client.get("/download").text
    assert site.client.post(PREFIX + "/desktop/withdraw").status_code == 409
    assert len(list(site.desktop.glob("*.zip"))) == 2  # both can be offered again


def test_the_desktop_announces_a_version_that_only_this_server_offers(site):
    downloads = Settings(**{**CONTENT, "channels": []})
    notice = UpdateNoticeService(Settings(enabled=True, version="", notes=""), downloads, site.packages)
    assert asyncio.run(notice.current()) == {"notice": None}
    site.report()
    site.program()
    package = site.generate()["package"]
    site.client.post(f"{PREFIX}/desktop/packages/{package['id']}/publish")
    assert asyncio.run(notice.current())["notice"] == {"version": CONTENT["version"], "notes": "", "sizeBytes": 0}  # the whole size is not what they fetch


def test_a_broken_download_is_soon_tried_again_by_itself(site, monkeypatch):
    monkeypatch.setattr(client_programs, "AUTOMATIC_SECONDS", .02)
    site.report(current="1.2.3")
    site.program()
    first = site.generate()["package"]
    asked = []
    (site.updater / "requests").mkdir(exist_ok=True)

    async def broken(work, request):
        asked.append(request)
        (site.updater / "requests/request.json").unlink(missing_ok=True)
        raise client_programs.Problem("下载中断了")
    with site.client as client:
        client.post(f"{PREFIX}/desktop/packages/{first['id']}/publish")
        monkeypatch.setattr(client_programs.DesktopWork, "_arrival", broken)
        site.report(current="1.3.0", available={"version": "1.3.0", "release": "b" * 7})
        for _ in range(150):
            job = client.get(PREFIX).json()["desktop"]["job"]
            if job["state"] == "FAILED":
                break
            time.sleep(.02)
        wait = client_programs.datetime.strptime(job["retryAt"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=client_programs.timezone.utc).timestamp() - time.time()
        assert job["message"] == "下载中断了" and 120 < wait <= 180 and len(asked) == 1
        monkeypatch.setattr(client_programs, "DOWNLOAD_PAUSES", (0,))
        assert client.post(PREFIX + "/desktop/generate").status_code == 200  # by hand at once, and then again by itself
        for _ in range(150):
            if len(asked) > 2:
                break
            time.sleep(.02)
        assert len(asked) > 2


def test_a_broken_download_that_was_asked_for_by_hand_goes_on_by_itself(site, monkeypatch):
    monkeypatch.setattr(client_programs, "AUTOMATIC_SECONDS", .02)
    monkeypatch.setattr(client_programs, "DOWNLOAD_PAUSES", (0,))
    site.report(available={"version": "1.3.0", "release": "b" * 7})
    site.program()
    asked = []

    async def broken(work, request):
        asked.append(request)
        (site.updater / "requests/request.json").unlink(missing_ok=True)
        if len(asked) != 3:
            raise client_programs.Problem("下载中断了")
    monkeypatch.setattr(client_programs.DesktopWork, "_arrival", broken)

    def until(state, count):
        for _ in range(400):
            job = client.get(PREFIX).json()["desktop"]["job"]
            if job["state"] == state and len(asked) >= count:
                return job
            time.sleep(.02)
        raise AssertionError((job, asked))
    with site.client as client:
        assert client.get(PREFIX).json()["desktop"]["automatic"] != "ON"
        client.post(PREFIX + "/desktop/generate")
        until("DONE", 3)
        time.sleep(.2)
        assert len(asked) == 3
        client.post(PREFIX + "/desktop/generate")
        assert "retryAt" not in until("FAILED", 3 + client_programs.BY_HAND)
        time.sleep(.2)
        assert len(asked) == 3 + client_programs.BY_HAND  # then it waits for the owner


def test_elsewhere_nothing_is_packed_and_only_the_owner_may(tmp_path, monkeypatch):
    site = Site(tmp_path, monkeypatch, "dev")
    site.program()
    assert site.client.post(PREFIX + "/desktop/generate").status_code == 503
    client = FastAPI()
    client.include_router(create_client_download_router(DesktopPackages(None)))
    assert TestClient(client).get(DOWNLOAD + "x?until=1&key=1").status_code == 404
    staff = Person("2", "小王", roles=("DATA", "RULES", "PRODUCTS", "CONTENT", "OPERATIONS"))
    assert refusal(staff, "GET", PREFIX) == refusal(staff, "POST", PREFIX + "/desktop/generate") == "ADMIN_OWNER_REQUIRED"
    assert change("POST", PREFIX + "/desktop/generate")[:2] == ("多端生成管理", "生成桌面端")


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
    choose = lambda **options: site.client.post(PREFIX + "/desktop/options", json=options)
    assert choose(data="PROVINCE", countries=["VN"]).json()["detail"] == "DESKTOP_DATA_MISSING"
    assert choose(simulator=True).json()["detail"] == "DESKTOP_SAMPLE_MISSING"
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
    options = {"data": "PROVINCE", "countries": ["CN"], "language": "zh-CN", "simulator": True, "projects": False, "reader": False}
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
    value = choose(simulator=True).json()["desktop"]  # Saved alone, nothing is made.
    assert value["options"]["simulator"] and value["options"]["data"] == "NONE" and len(value["packages"]) == 2
    assert site.generate()["package"]["data"] == "NONE"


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


def test_as_many_packages_stay_as_the_owner_wants(site):
    site.report()
    made, publish = [], lambda row: site.client.post(f"{PREFIX}/desktop/packages/{row['id']}/publish").json()["desktop"]
    for index in range(4):
        site.program(f"1.2.{index}", str(index) * 7)
        made.append(site.generate()["package"])
        if index == 0:
            publish(made[0])
    keep = lambda count: site.client.post(PREFIX + "/desktop/keep", json={"count": count})
    assert keep(1).status_code == keep(101).status_code == 422
    value = site.view()["desktop"]
    assert value["keep"] == 5 and [row["id"] for row in value["packages"]] == [row["id"] for row in reversed(made)]
    assert value["space"]["used"] >= 4 * value["space"]["each"] * .9 > 0 and value["space"]["free"] > 0
    value = keep(3).json()["desktop"]  # the published one is the oldest and stays
    assert [row["version"] for row in value["packages"]] == ["1.2.3", "1.2.2", "1.2.0"]
    assert len(list(site.desktop.glob("*.zip"))) == len(list(site.desktop.glob("*.files.json"))) == 3
    assert publish(made[3])["automatic"] == "ON"
    began = site.client.get(client_programs.UPDATE).json()["files"][1]["sha256"]
    value = publish(made[2])  # an older one, chosen by hand: the newest does not come back by itself
    assert (value["published"]["version"], value["automatic"]) == ("1.2.2", "WAITING")
    assert site.client.get(f"{client_programs.UPDATE}/{began}").status_code == 200  # somebody was updating
    assert site.client.post(PREFIX + "/desktop/withdraw").json()["desktop"]["published"]["version"] == "1.2.3"
    assert site.settings.value["version"] == "1.2.3"
    assert site.client.post(PREFIX + "/desktop/withdraw").json()["desktop"]["published"] is None
    assert site.settings.value["version"] == CONTENT["version"]


def test_differences_and_the_reader_for_installed_programs(site, monkeypatch):
    update, folder = client_programs.UPDATE, site.updater / "desktop"
    reader, change = b"reader" * 100, b"difference"
    ask = lambda sha, **more: site.client.get(f"{update}/{sha}", follow_redirects=False, **more)
    site.report()
    site.program()
    (folder / "components").mkdir()
    (folder / "patches").mkdir()
    for index in range(2):
        (folder / f"components/bill-reader.zip.part0{index}").write_bytes(reader[index * 300:index * 300 + 300])
    form = lambda content: {"sha256": hashlib.sha256(content).hexdigest(), "sizeBytes": len(content), "head": ""}
    row = {"name": "YHCPowerOS.exe", "sha256": hashlib.sha256(change).hexdigest(), "packedBytes": len(change), "from": form(b"old"), "to": form(b"program1.2.3")}
    other = {**row, "to": form(b"another program")}
    (folder / "patches/index.json").write_text(json.dumps({"format": 1, "patches": [row, other]}))
    (folder / "patches" / row["sha256"]).write_bytes(change)

    package = site.generate()["package"]
    whole = site.generate(reader=True)["package"]
    names = lambda one: ZipFile(BytesIO(ZipFile(BytesIO(site.client.get(site.client.post(f"{PREFIX}/desktop/packages/{one['id']}/link").json()["url"]).content))
                                        .read("程序压缩包.zip"))).namelist()
    assert "site-data/components/bill-reader.zip" not in names(package) and "site-data/components/bill-reader.zip" in names(whole)
    site.client.post(f"{PREFIX}/desktop/packages/{package['id']}/publish")
    assert "patches" not in site.client.get(update).json()  # programs up to 0.2.36 refuse a list with more in it
    assert site.client.get(update + "?form=2").json()["patches"] == [{**row, "seal": None}]
    assert ask(row["sha256"]).content == change
    sha = hashlib.sha256(reader).hexdigest()
    assert ask(sha).content == reader and ask(sha, headers={"Range": "bytes=500-"}).content == reader[500:]

    # An older program that is still kept asks for the reader of its own version.
    site.program("1.2.4", "b" * 7)
    for part in (folder / "components").iterdir():
        part.write_bytes(b"new")
    newer = site.generate(reader=False)["package"]
    site.client.post(f"{PREFIX}/desktop/packages/{newer['id']}/publish")
    assert ask(sha).content == reader and ask(hashlib.sha256(b"newnew").hexdigest()).content == b"newnew"
    assert site.client.get(update + "?form=2").json()["patches"] == []  # made for another program

    # What nobody needs any more goes after a day.
    monkeypatch.setattr(client_programs, "UNUSED_SECONDS", -1)
    site.client.post(PREFIX + "/desktop/keep", json={"count": 2})
    site.client.post(f"{PREFIX}/desktop/packages/{site.generate()['package']['id']}/publish")
    assert ask(sha).status_code == 404 and not (site.packages.parts / sha).exists()


def test_the_small_installer_fetches_the_published_package_with_its_data(site, monkeypatch, tmp_path):
    ask = lambda address: site.client.get(address)
    folder = site.updater / "desktop/starter"
    site.report()
    site.program("0.2.38")
    folder.mkdir()
    (folder / "starter.exe").write_bytes(b"MZ" + STARTER_ROOM + b"end")
    (folder / "id.txt").write_text("one")
    (tmp_path / "prices.json").write_text("prices")

    async def exported(work, options):
        return {"catalog/prices.json": tmp_path / "prices.json"}
    monkeypatch.setattr(client_programs.DesktopWork, "_data", exported)
    made = site.generate(data="PROVINCE", countries=["CN"])
    assert made["starter"] | {"createdAt": ""} == {"fileName": "源和储-安装程序.exe", "sizeBytes": len(STARTER_ROOM) + 5, "signedBy": None, "createdAt": "", "address": client_programs.STARTER, "ready": False}
    assert ask(client_programs.STARTER).status_code == 404 and "<strong>在线安装" not in ask("/download").text
    assert ask(client_programs.WHOLE).json() == {"sha256": None, "sizeBytes": 0}
    site.client.post(f"{PREFIX}/desktop/packages/{made['package']['id']}/publish")
    content = ask(client_programs.STARTER)
    assert json.loads(content.content[2:-3]) == {"origin": ORIGIN, "name": "源和储", "environment": "staging"}
    assert "attachment" in content.headers["content-disposition"] and "<strong>在线安装" in ask("/download").text
    whole = ask(client_programs.WHOLE).json()
    package = ask(f"{client_programs.UPDATE}/{whole['sha256']}").content
    assert (hashlib.sha256(package).hexdigest(), len(package)) == (whole["sha256"], whole["sizeBytes"])
    inner = ZipFile(BytesIO(ZipFile(BytesIO(package)).read("程序压缩包.zip"))).namelist()
    assert "YHCPowerOS.exe" in inner and "site-data/catalog/prices.json" in inner
    assert (whole["sha256"], whole["sizeBytes"]) == (made["package"]["sha256"], made["package"]["sizeBytes"])
    view = site.view()["desktop"]["limits"]
    assert view["installBytes"] == whole["sizeBytes"] and view["updateBytes"] == 0

    # The same file stays for as long as nothing in it changes; a new name makes a new one.
    (folder / "starter.exe").write_bytes(b"MZ" + STARTER_ROOM + b"compiled again")
    site.program("0.2.39", "b" * 7)
    assert site.generate()["starter"]["createdAt"] == made["starter"]["createdAt"] and ask(client_programs.STARTER).content == content.content
    monkeypatch.setattr(BRAND, "name", "晴天:能源")
    assert site.generate()["starter"]["fileName"] == "晴天能源-安装程序.exe"
    assert json.loads(ask(client_programs.STARTER).content[2:].partition(b"compiled")[0])["name"] == "晴天:能源"


def test_example_projects_and_the_key_for_brands(site, monkeypatch, tmp_path):
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    key = rsa.generate_private_key(65537, 2048)
    (tmp_path / "key.pem").write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    (tmp_path / "key.pem").chmod(0o600)
    monkeypatch.setenv("YHCPOWER_OEM_SIGNING_KEY_FILE", str(tmp_path / "key.pem"))
    monkeypatch.setattr(client_programs, "EXAMPLES", {"projects.sqlite3": hashlib.sha256(b"projects").hexdigest()})

    async def exported(work, options):
        return {}
    monkeypatch.setattr(client_programs.DesktopWork, "_data", exported)
    site.report()
    site.program("0.2.22")
    options = {"data": "PROVINCE", "countries": ["CN"], "projects": True}
    ask = lambda **body: site.client.post(PREFIX + "/desktop/generate", json=body).json()["detail"]
    assert ask(**options) == "DESKTOP_EXAMPLES_MISSING"
    assert site.client.put(PREFIX + "/desktop/sample/projects.sqlite3", content=b"projects").json()["desktop"]["examplesReady"] is True
    assert ask(projects=True) == "DESKTOP_DATA_MISSING"
    assert site.generate(**options)["job"]["message"] == "DESKTOP_PROGRAM_TOO_OLD"

    def inside(package):
        link = site.client.post(f"{PREFIX}/desktop/packages/{package['id']}/link").json()["url"]
        return ZipFile(BytesIO(ZipFile(BytesIO(site.client.get(link).content)).read("程序压缩包.zip")))
    assert "brandKey" not in json.loads(inside(site.generate(data="NONE")["package"]).read(".oem/site.json"))
    site.program("0.2.23", "b" * 7)
    package = inside(site.generate(**options)["package"])
    assert package.read("site-data/projects/bundled-projects.sqlite3") == b"projects"
    public = base64.b64decode(json.loads(package.read(".oem/site.json"))["brandKey"])
    assert public == key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.PKCS1)

    # Only an installer that this site made may go into an OEM package.
    signer = PackageSigner("staging", tmp_path / "key.pem", None, site.packages.issued)
    brand = {"display_name": "晴天", "logo": b"logo"}
    assert json.loads(base64.b64decode(signer.envelope("1", brand, b"installer", b"")["descriptor"]))["installerSha256"] == hashlib.sha256(b"installer").hexdigest()
    for installer, signature in ((b"other", b""), (b"installer", b"signature")):
        with pytest.raises(HTTPException, match="OEM_INSTALLER_REFUSED"):
            signer.envelope("1", brand, installer, signature)


def test_the_net_disks_are_named_until_they_hold_the_new_installer(site):
    site.report()
    site.program()
    with site.client as client:
        limits = {"enabled": True, "account": 1, "address": 5, "gigabytes": 7}
        assert client.post(PREFIX + "/desktop/limits", json={**limits, "gigabytes": 0}).status_code == 422
        assert client.post(PREFIX + "/desktop/limits", json=limits).json()["desktop"]["limits"] == {**limits, "updates": 50, "installs": 50, "times": 0, "bytes": 0, "updateBytes": 0, "installBytes": 0}
    package = site.generate()["package"]
    # The number that stood for all belongs to the net disks from now on.
    desktop = site.client.post(f"{PREFIX}/desktop/packages/{package['id']}/publish").json()["desktop"]
    assert desktop["disks"] == {"any": True, "version": "1.2.3", "behind": [{"name": "百度网盘", "version": CONTENT["version"]}]}
    ask = lambda: site.client.post(WEB + "/download", headers=SIGNED_IN)
    assert ask().status_code == 200 and ask().json()["detail"] == "DOWNLOAD_LIMIT_ACCOUNT"
    now = site.view()["desktop"]["limits"]
    assert (now["times"], now["bytes"]) == (1, package["sizeBytes"])


def test_the_owner_sees_what_the_download_does_and_can_stop_it(site, monkeypatch):
    monkeypatch.setattr(client_programs, "FOLLOW_SECONDS", .01)
    site.report(available={"version": "1.3.0", "release": "b" * 7})
    site.program()
    with site.client as client:
        assert client.post(PREFIX + "/desktop/stop").json()["desktop"]["job"] is None  # nothing to stop
        client.post(PREFIX + "/desktop/generate")
        asked = json.loads((site.updater / "requests/request.json").read_text(encoding="utf-8"))["id"]
        (site.updater / "requests/request.json").unlink()
        path = site.updater / "status.json"
        status = json.loads(path.read_text(encoding="utf-8"))
        status["desktop"]["job"] = {"id": asked, "state": "RUNNING", "version": "1.3.0", "phase": "WHOLE", "line": "GitHub", "percent": None}
        path.write_text(json.dumps(status), encoding="utf-8")
        time.sleep(.1)
        job = client.get(PREFIX).json()["desktop"]["job"]
        assert (job["phase"], job["line"], job["stillMinutes"], job["stoppable"]) == ("WHOLE", "GitHub", 0, True)
        client.post(PREFIX + "/desktop/stop")
        assert (site.updater / "requests/stop").read_text() == asked
        time.sleep(.1)
        job = client.get(PREFIX).json()["desktop"]["job"]
        assert (job["state"], job["message"]) == ("FAILED", "DESKTOP_STOPPED") and "retryAt" not in job
