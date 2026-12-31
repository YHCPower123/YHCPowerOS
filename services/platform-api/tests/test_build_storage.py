"""Where the contents of 工程记录 lie: the data disk or the bucket."""
import asyncio
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading

import pytest

from yhcpower_platform import object_storage
from yhcpower_platform.build_records import storage
from yhcpower_platform.object_storage import ObjectStorage

VALUE = {"secretId": "AKID" + "a" * 28, "secretKey": "b" * 32, "bucket": "sun-1250000000", "region": "ap-guangzhou", "downloadBucket": "moon-1250000000"}
DATA = b"\xff\xd8\xff photo"
NAME = hashlib.sha256(DATA).hexdigest()


def test_the_disk_keeps_a_file_once_under_its_fingerprint(monkeypatch, tmp_path):
    monkeypatch.setattr(ObjectStorage, "configured", classmethod(lambda cls: None))
    monkeypatch.setenv(storage.FOLDER, str(tmp_path))
    assert storage.place_now() == storage.DISK
    asyncio.run(storage.keep(storage.DISK, NAME, DATA))
    before = (tmp_path / NAME[:2] / NAME).stat().st_mtime_ns
    asyncio.run(storage.keep(storage.DISK, NAME, DATA))
    files = [path for path in tmp_path.rglob("*") if path.is_file()]
    assert files == [tmp_path / NAME[:2] / NAME] and files[0].stat().st_mtime_ns == before
    assert asyncio.run(storage.fetch(storage.DISK, NAME)) == DATA
    # Half a file from a full disk is replaced; a changed one is not handed out.
    files[0].write_bytes(DATA[:4])
    with pytest.raises(storage.ContentError, match="DAMAGED"):
        asyncio.run(storage.fetch(storage.DISK, NAME))
    asyncio.run(storage.keep(storage.DISK, NAME, DATA))
    assert asyncio.run(storage.fetch(storage.DISK, NAME)) == DATA
    for _ in range(2):  # Gone already is as good as gone.
        asyncio.run(storage.remove(storage.DISK, NAME))
    with pytest.raises(storage.ContentError, match="FETCH"):
        asyncio.run(storage.fetch(storage.DISK, NAME))
    for wrong in ("../" + NAME, "0" * 64):
        with pytest.raises(storage.ContentError):
            asyncio.run(storage.fetch(storage.DISK, wrong))
    monkeypatch.delenv(storage.FOLDER)
    with pytest.raises(storage.ContentError, match="KEEP"):
        asyncio.run(storage.keep(storage.DISK, NAME, DATA))


@pytest.fixture
def bucket(monkeypatch):
    files, answer = {}, {"status": 200}

    class Cloud(BaseHTTPRequestHandler):
        def do_PUT(self):
            assert self.headers["Authorization"].startswith("q-sign-algorithm=sha1&q-ak=AKID")
            content = self.rfile.read(int(self.headers["Content-Length"]))
            if answer["status"] == 200:
                files[self.path] = content
            self.send_response(answer["status"])
            self.send_header("ETag", '"%s"' % hashlib.md5(content).hexdigest())
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self):
            assert self.headers["Authorization"].startswith("q-sign-algorithm=sha1&q-ak=AKID") and "?" not in self.path
            content = files.get(self.path)
            self.send_response(200 if content is not None else 404)
            self.send_header("Content-Length", str(len(content or b"")))
            self.end_headers()
            self.wfile.write(content or b"")

        def do_DELETE(self):
            files.pop(self.path, None)
            self.send_response(204)
            self.end_headers()

        def log_message(self, *arguments):
            pass
    server = ThreadingHTTPServer(("127.0.0.1", 0), Cloud)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    # The bucket is part of the path here, so that a test sees which one was asked.
    monkeypatch.setattr(object_storage, "ENDPOINT", f"http://127.0.0.1:{server.server_port}/{{bucket}}")
    monkeypatch.setattr(ObjectStorage, "configured", classmethod(lambda cls: cls(VALUE)))
    yield files, answer
    server.shutdown()


def test_the_private_bucket_keeps_it_and_not_the_one_for_downloads(bucket, monkeypatch, tmp_path):
    files, answer = bucket
    monkeypatch.setenv(storage.FOLDER, str(tmp_path))
    place = storage.place_now()
    assert place == "ap-guangzhou/sun-1250000000"
    asyncio.run(storage.keep(place, NAME, DATA))
    assert files == {f"/sun-1250000000/build-records/{NAME[:2]}/{NAME}": DATA} and not list(tmp_path.iterdir())
    assert asyncio.run(storage.fetch(place, NAME)) == DATA
    # The site was given another bucket: older files are still read where they were put.
    monkeypatch.setattr(ObjectStorage, "configured", classmethod(lambda cls: cls({**VALUE, "bucket": "star-1250000000"})))
    assert asyncio.run(storage.fetch(place, NAME)) == DATA
    asyncio.run(storage.remove(place, NAME))
    assert files == {}
    answer["status"] = 403
    with pytest.raises(storage.ContentError, match="KEEP"):
        asyncio.run(storage.keep(storage.place_now(), NAME, DATA))
    with pytest.raises(storage.ContentError, match="FETCH"):
        asyncio.run(storage.fetch(storage.place_now(), NAME))
    # Without the settings nothing in a bucket can be read, and that is said.
    monkeypatch.setattr(ObjectStorage, "configured", classmethod(lambda cls: None))
    with pytest.raises(storage.ContentError, match="FETCH"):
        asyncio.run(storage.fetch(place, NAME))
