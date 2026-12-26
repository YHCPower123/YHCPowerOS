"""The bucket that hands out the installers; a small server stands in for it."""
import asyncio
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
from urllib.parse import parse_qs, urlsplit

import pytest

from test_client_programs import DOWNLOAD, PREFIX, SIGNED_IN, WEB, site  # noqa: F401
from yhcpower_platform import object_storage
from yhcpower_platform.client_programs import CloudCopies
from yhcpower_platform.object_storage import ObjectStorage

VALUE = {"secretId": "AKID" + "a" * 28, "secretKey": "b" * 32, "bucket": "sun-1250000000", "region": "ap-guangzhou"}


@pytest.fixture
def bucket(monkeypatch):
    files, answer = {}, {"status": 200}

    class Cloud(BaseHTTPRequestHandler):
        def do_PUT(self):
            assert self.headers["Authorization"].startswith("q-sign-algorithm=sha1&q-ak=AKID") and "Transfer-Encoding" not in self.headers
            content = self.rfile.read(int(self.headers["Content-Length"]))
            if answer["status"] == 200:
                files[self.path] = content
            self.send_response(answer["status"])
            self.send_header("ETag", '"%s"' % hashlib.md5(content).hexdigest())
            self.end_headers()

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


def test_the_owner_can_try_the_bucket(bucket):
    files, answer = bucket
    assert asyncio.run(ObjectStorage(VALUE).check()) == "OK" and not files
    for status, result in ((403, "STORAGE_KEY"), (404, "STORAGE_BUCKET"), (500, "STORAGE_NO_ANSWER")):
        answer["status"] = status
        assert asyncio.run(ObjectStorage(VALUE).check()) == result
