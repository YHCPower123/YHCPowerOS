"""The bucket that hands out the installers; a small server stands in for it."""
import asyncio
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
import threading
from urllib.parse import parse_qs, urlsplit
import zlib

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from test_client_programs import DOWNLOAD, PREFIX, SIGNED_IN, WEB, site  # noqa: F401
from yhcpower_platform import client_programs, download_limits, object_storage
from yhcpower_platform.client_programs import UPDATE, CloudCopies
from yhcpower_platform.download_limits import GB, DownloadLimits, Limits
from yhcpower_platform.object_storage import ObjectStorage
from yhcpower_platform.site_config import ConfigError, clean

VALUE = {"secretId": "AKID" + "a" * 28, "secretKey": "b" * 32, "bucket": "sun-1250000000", "region": "ap-guangzhou"}
APART = {**VALUE, "downloadBucket": "moon-1250000000"}
WITH_CDN = {**APART, "cdnDomain": "dl.sun.example", "cdnKey": "cdnkey1"}


@pytest.fixture
def bucket(monkeypatch):
    files, answer, named = {}, {"status": 200}, {}
    answer["named"] = named

    class Cloud(BaseHTTPRequestHandler):
        def do_PUT(self):
            assert self.headers["Authorization"].startswith("q-sign-algorithm=sha1&q-ak=AKID") and "Transfer-Encoding" not in self.headers
            content = self.rfile.read(int(self.headers["Content-Length"]))
            if answer["status"] == 200:
                files[self.path] = content
                named[self.path] = self.headers.get("Content-Disposition")
            self.send_response(answer["status"])
            self.send_header("ETag", '"%s"' % hashlib.md5(content).hexdigest())
            self.end_headers()

        def do_GET(self):
            """The CDN in front of the bucket."""
            path, _, query = self.path.partition("?sign=")
            given = query.split("-") if query else []
            right = len(given) == 4 and given[3] == hashlib.md5(f"{path}-{'-'.join(given[:3])}-{answer.get('key', 'cdnkey1')}".encode()).hexdigest()
            content = files.get(path, b"") if right or answer.get("open") else b""
            self.send_response(answer.get("cdn", 200) if content else 403)
            self.end_headers()
            self.wfile.write(content)

        def do_DELETE(self):
            files.pop(self.path, None)
            self.send_response(204)
            self.end_headers()

        def log_message(self, *arguments):
            pass
    server = ThreadingHTTPServer(("127.0.0.1", 0), Cloud)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(object_storage, "ENDPOINT", f"http://127.0.0.1:{server.server_port}")
    monkeypatch.setattr(ObjectStorage, "configured", classmethod(lambda cls: cls(VALUE)))
    yield files, answer
    server.shutdown()


def test_the_signature_is_the_one_of_tencent(monkeypatch):
    """Expected values made with cos-python-sdk-v5 1.9.47."""
    monkeypatch.setattr(object_storage, "time", lambda: 1_800_000_000)
    storage = ObjectStorage(VALUE)
    put = storage.signature("PUT", "yhcpoweros/desktop/a1.zip", 600, headers={"Host": "sun-1250000000.cos.ap-guangzhou.myqcloud.com", "Content-Length": "12"})
    link = storage.link("yhcpoweros/desktop/a1.zip", "晴天 1.zip", 600)
    assert put.endswith("q-header-list=content-length;host&q-url-param-list=&q-signature=1676b14f93895551b79f6facecf70d472bd876bf")
    assert parse_qs(urlsplit(link).query)["q-signature"] == ["90e44dc30a28bd03c432d842ac34faae9d5acb02"]


def test_the_published_installer_comes_from_the_bucket_and_old_ones_leave_it(site, bucket):  # noqa: F811
    files, answer = bucket
    copies = CloudCopies(site.packages)
    publish = lambda row: site.client.post(f"{PREFIX}/desktop/packages/{row['id']}/publish").json()["desktop"]
    link = lambda: site.client.post(WEB + "/download", headers=SIGNED_IN).json()["url"]
    site.report()
    site.program()
    first = site.generate()["package"]
    assert site.view()["desktop"]["storage"]["state"] == "READY" and not files  # nothing published, nothing copied
    assert publish(first)["storage"]["state"] == "RUNNING"
    assert link().startswith(DOWNLOAD)  # until the copy is complete
    answer["status"] = 403
    asyncio.run(copies.sync())
    assert copies.view(site.packages.state()) == {"state": "FAILED", "percent": None, "message": "STORAGE_KEY"}
    answer["status"] = 200
    asyncio.run(copies.sync())
    assert copies.view(site.packages.state())["state"] == "READY"
    path = f"/yhcpoweros/desktop/{first['id']}.zip"
    assert hashlib.sha256(files[path]).hexdigest() == first["sha256"] and path in link()
    trial = site.client.post(f"{PREFIX}/desktop/packages/{first['id']}/link").json()["url"]
    assert DOWNLOAD in trial

    site.client.post(PREFIX + "/desktop/keep", json={"count": 2})
    for index in range(2):
        site.program(f"1.3.{index}", str(index) * 7)
        publish(site.generate()["package"])
        asyncio.run(copies.sync())
    assert len(files) == 2 and path not in files
    whole = site.client.get(client_programs.WHOLE).json()  # the small installer gets the same copy
    sent = site.client.get(f"{UPDATE}/{whole['sha256']}?form=2", follow_redirects=False)
    identity = site.view()["desktop"]["published"]["id"]
    assert sent.status_code == 302 and f"/yhcpoweros/desktop/{identity}.zip" in sent.headers["location"]


def test_installed_programs_are_sent_to_the_cdn(site, bucket, monkeypatch):  # noqa: F811
    files, answer = bucket
    monkeypatch.setattr(object_storage, "CDN", object_storage.ENDPOINT)
    monkeypatch.setattr(ObjectStorage, "configured", classmethod(lambda cls: cls(WITH_CDN)))
    monkeypatch.setattr(client_programs, "COPIED", 1000)
    site.report()
    site.program()
    (site.updater / "desktop/program/resources/model.bin.part00").write_bytes(content := os.urandom(3000))
    for index in (1, 2):
        (site.updater / f"desktop/program/resources/model.bin.part0{index}").unlink()
    manifest = site.updater / "desktop/manifest.txt"
    manifest.write_text(manifest.read_text().replace(hashlib.sha256(b"x" * 3000).hexdigest(), hashlib.sha256(content).hexdigest()))
    package = site.generate()["package"]
    site.client.post(f"{PREFIX}/desktop/packages/{package['id']}/publish")
    rows = {row["name"]: row for row in site.client.get(UPDATE).json()["files"]}
    ask = lambda name, query="?form=2": site.client.get(f"{UPDATE}/{rows[name]['sha256']}{query}", follow_redirects=False)
    assert ask("resources/model.bin").status_code == 200  # not copied yet
    asyncio.run(CloudCopies(site.packages).sync())
    assert len(files) == 2 and answer["named"][f"/yhcpoweros/desktop/{package['id']}.zip"].startswith("attachment; filename*=UTF-8''")
    sent = ask("resources/model.bin")
    assert sent.status_code == 302
    assert zlib.decompress(httpx.get(sent.headers["location"]).content, -15) == content
    assert ask("installer.exe").status_code == 200  # too small for a copy
    for query in ("", "?form=2&direct=true"):  # programs up to 0.2.36, and those that cannot reach the CDN
        assert zlib.decompress(ask("resources/model.bin", query).content, -15) == content


def test_copies_made_up_to_0_2_46_are_not_used_and_go(site, bucket, monkeypatch):  # noqa: F811
    """Two copying jobs at once had left empty files in the bucket, marked as good."""
    files, _ = bucket
    monkeypatch.setattr(client_programs, "COPIED", 1000)
    site.report()
    site.program()
    (site.updater / "desktop/program/resources/model.bin.part00").write_bytes(content := os.urandom(3000))
    for index in (1, 2):
        (site.updater / f"desktop/program/resources/model.bin.part0{index}").unlink()
    manifest = site.updater / "desktop/manifest.txt"
    manifest.write_text(manifest.read_text().replace(hashlib.sha256(b"x" * 3000).hexdigest(), hashlib.sha256(content).hexdigest()))
    package = site.generate()["package"]
    site.client.post(f"{PREFIX}/desktop/packages/{package['id']}/publish")
    sha = next(row["sha256"] for row in site.client.get(UPDATE).json()["files"] if row["name"] == "resources/model.bin")
    ask = lambda: site.client.get(f"{UPDATE}/{sha}?form=2", follow_redirects=False)
    old = f"/yhcpoweros/desktop/files/{sha}"
    files[old] = b""
    site.packages.keep_remote({"files/" + sha: ObjectStorage.downloads().place})
    assert ask().status_code == 200 and zlib.decompress(ask().content, -15) == content  # at once, before any new copy

    async def twice():
        await asyncio.gather(*(CloudCopies(site.packages).sync() for _ in range(2)))
    asyncio.run(twice())
    assert old not in files and zlib.decompress(files[f"/yhcpoweros/desktop/parts/{sha}"], -15) == content
    assert ask().status_code == 302


def test_a_copy_that_is_cut_short_is_not_taken_for_good(bucket, tmp_path):
    files, _ = bucket
    (tmp_path / "source").write_bytes(b"0123456789")
    storage = ObjectStorage.configured()
    asyncio.run(storage.put("a", tmp_path / "source", part=(2, 5)))
    assert files["/a"] == b"23456"
    with pytest.raises(object_storage.StorageError):
        asyncio.run(storage.put("b", tmp_path / "source", part=(8, 5)))


def test_the_copying_job_runs_once(tmp_path, monkeypatch):
    begun = []

    async def follow(self):
        begun.append(self)
    monkeypatch.setattr(CloudCopies, "follow", follow)
    app = FastAPI()
    app.include_router(client_programs.create_client_programs_router(str(tmp_path / "updater"), str(tmp_path / "desktop"), "staging", None, True))
    with TestClient(app):
        pass
    assert len(begun) == 1


def test_the_daily_amount_for_updates(tmp_path, monkeypatch):
    monkeypatch.setattr(download_limits, "UPDATE_BYTES", 3 * GB)
    limits = DownloadLimits(tmp_path)
    limits.save(Limits(updates=4))
    assert [limits.update("a", 2 * GB), limits.update("a", 2 * GB), limits.updates_full()] == [None, "DOWNLOAD_LIMIT_ADDRESS", None]
    assert [limits.update("b", 2 * GB), limits.update("c", 1)] == [None, "DOWNLOAD_LIMIT_DAY"]
    assert limits.updates_full() == {"bytes": 4 * GB, "gigabytes": 4} and limits.view()["updateBytes"] == 4 * GB
    assert [limits.install("a", 2 * GB), limits.installs_full()] == [None, None]  # an amount of its own
    limits.save(Limits(installs=3))
    assert limits.install("b", 2 * GB) == "DOWNLOAD_LIMIT_DAY" and limits.installs_full() == {"bytes": 2 * GB, "gigabytes": 3}


def test_the_cdn_is_tried_with_the_bucket(bucket, monkeypatch):
    files, answer = bucket
    monkeypatch.setattr(object_storage, "CDN", object_storage.ENDPOINT)
    check = lambda: asyncio.run(ObjectStorage(WITH_CDN).check())
    assert check() == "OK" and not files
    for change, result in (({"open": True}, "STORAGE_CDN_OPEN"), ({"key": "other"}, "STORAGE_CDN_KEY"), ({"cdn": 404}, "STORAGE_CDN_SOURCE")):
        answer.update(change)
        assert check() == result
        for key in change:
            del answer[key]


def test_the_owner_can_try_the_bucket(bucket):
    files, answer = bucket
    assert asyncio.run(ObjectStorage(VALUE).check()) == "OK" and not files
    for status, result in ((403, "STORAGE_KEY"), (404, "STORAGE_BUCKET"), (500, "STORAGE_NO_ANSWER")):
        answer["status"] = status
        assert asyncio.run(ObjectStorage(VALUE).check()) == result


def test_downloads_and_backups_have_a_bucket_each(monkeypatch):
    monkeypatch.setattr(ObjectStorage, "configured", classmethod(lambda cls: cls(WITH_CDN)))
    assert ObjectStorage.configured().place == "ap-guangzhou/sun-1250000000"  # backup_copy.py
    assert ObjectStorage.downloads().place == "ap-guangzhou/moon-1250000000" and ObjectStorage.downloads().cdn
    assert ObjectStorage(VALUE).for_downloads().place == ObjectStorage(VALUE).place  # filled in before there were two

    refused = {}

    async def send(self, method, name, *arguments, **more):
        if self.place in refused:
            raise object_storage.StorageError(refused[self.place])
    monkeypatch.setattr(ObjectStorage, "_send", send)
    check = lambda: asyncio.run(ObjectStorage(APART).check())
    assert check() == "OK"
    refused["ap-guangzhou/moon-1250000000"] = "KEY"
    assert check() == "STORAGE_DOWNLOAD_KEY"
    refused["ap-guangzhou/moon-1250000000"] = "BUCKET"
    assert check() == "STORAGE_DOWNLOAD_BUCKET"
    refused["ap-guangzhou/sun-1250000000"] = "KEY"
    assert check() == "STORAGE_KEY"


def test_a_cdn_never_stands_in_front_of_the_backups():
    for value in (VALUE, APART, WITH_CDN):
        assert clean("storage", value, {}) == value
    for value in ({**WITH_CDN, "downloadBucket": ""}, {**APART, "downloadBucket": VALUE["bucket"]}):
        with pytest.raises(ConfigError, match="INPUT:downloadBucket"):
            clean("storage", value, {})
