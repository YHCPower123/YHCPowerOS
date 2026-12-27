"""The copy of the daily backup away from the server, and the look at other sites."""
import asyncio
from datetime import date, datetime, timedelta, timezone
import hashlib
import io
import os
from pathlib import Path
import subprocess

import httpx
import pytest

from yhcpower_platform import backup_copy
from yhcpower_platform.admin_staff.health import read_backup, unreachable, watched_addresses
from yhcpower_platform.notifications.work_notices import problems
from yhcpower_platform.object_storage import ObjectStorage, StorageError

VALUE = {"secretId": "AKID" + "a" * 28, "secretKey": "b" * 32, "bucket": "sun-1250000000", "region": "ap-guangzhou"}
NEW = "database-20270110-193000.dump"
SCRIPT = Path(__file__).parents[3] / "deploy/production/offsite.sh"


def bucket(files: dict, put=200, etag=None):
    def answer(request: httpx.Request):
        assert request.headers["Authorization"].startswith("q-sign-algorithm=sha1&q-ak=AKID")
        name = request.url.path.lstrip("/")
        if request.method == "PUT":
            content = request.read()
            assert int(request.headers["Content-Length"]) == len(content)
            if put == 200:
                files[name] = content
            return httpx.Response(put, headers={"ETag": '"%s"' % (etag or hashlib.md5(content).hexdigest())})
        if request.method == "GET":
            assert request.url.params["prefix"] == "backups/"
            return httpx.Response(200, text="".join(f"<Contents><Key>{key}</Key></Contents>" for key in files))
        files.pop(name)
        return httpx.Response(204)
    return httpx.AsyncClient(transport=httpx.MockTransport(answer))


def send(files, content=b"x" * 3_000_000, size=None, **more):
    return asyncio.run(backup_copy.copy(ObjectStorage(VALUE), NEW, len(content) if size is None else size, io.BytesIO(content),
                                        today=date(2027, 1, 10), client=bucket(files, **more)))


def test_the_copy_arrives_and_only_old_copies_of_ours_go():
    files = {"backups/database-20261201-193000.dump": b"old", "backups/files-20261201-193000.tar.gz": b"old",
             "backups/files-20261220-193000.tar.gz": b"kept", "backups/mine.txt": b"theirs", "desktop/database-20200101-000000.dump": b"theirs"}
    assert send(files) == ["backups/database-20261201-193000.dump", "backups/files-20261201-193000.tar.gz"]
    assert sorted(files) == ["backups/" + NEW, "backups/files-20261220-193000.tar.gz", "backups/mine.txt", "desktop/database-20200101-000000.dump"]
    assert len(files["backups/" + NEW]) == 3_000_000


@pytest.mark.parametrize("more,reason", [({"put": 403}, "KEY"), ({"put": 404}, "BUCKET"), ({"put": 500}, "NO_ANSWER"), ({"etag": "0" * 32}, "INCOMPLETE")])
def test_a_copy_that_did_not_arrive_whole_is_a_failure_and_removes_nothing(more, reason):
    files = {"backups/database-20261201-193000.dump": b"old"}
    with pytest.raises(StorageError, match=reason):
        send(files, **more)
    assert "backups/database-20261201-193000.dump" in files


def test_only_backup_names_are_sent():
    for name in ("../site.env", "backups/x.dump", "database-1.dump", ""):
        with pytest.raises(ValueError):
            asyncio.run(backup_copy.copy(ObjectStorage(VALUE), name, 3, io.BytesIO(b"abc"), client=bucket({})))


def test_without_storage_settings_it_says_so(monkeypatch, capsys):
    monkeypatch.setattr(ObjectStorage, "configured", classmethod(lambda cls: None))
    assert backup_copy.main([NEW, "3"]) == 3 and "系统配置" in capsys.readouterr().err
    assert backup_copy.main([NEW]) == 64


@pytest.mark.parametrize("status,ok,failed", [(0, True, False), (3, False, False), (1, False, True)])
def test_the_server_script_records_what_happened_and_never_fails_the_backup(tmp_path, status, ok, failed):
    tools = tmp_path / "bin"
    tools.mkdir()
    (tools / "docker").write_text(f"#!/bin/sh\necho \"$@\" > {tmp_path}/called; cat > {tmp_path}/got; exit {status}\n")
    (tools / "docker").chmod(0o755)
    folder = tmp_path / "backup"
    folder.mkdir()
    (folder / NEW).write_bytes(b"12345")
    done = subprocess.run(["sh", str(SCRIPT), str(folder / NEW)], env={**os.environ, "PATH": f"{tools}:{os.environ['PATH']}"})
    assert done.returncode == 0 and (tmp_path / "got").read_bytes() == b"12345"
    assert (tmp_path / "called").read_text().split() == ["exec", "-i", "yhc-site", "python", "-m", "yhcpower_platform.backup_copy", NEW, "5"]
    assert ((folder / "OFFSITE_OK").exists(), (folder / "OFFSITE_FAILED").exists()) == (ok, failed)


def test_a_later_file_does_not_hide_that_the_database_was_not_copied(tmp_path):
    tools = tmp_path / "bin"
    tools.mkdir()
    (tools / "docker").write_text('#!/bin/sh\ncat >/dev/null\ncase "$*" in *database-*) exit "$BAD" ;; esac\n')
    (tools / "docker").chmod(0o755)
    files = [tmp_path / NEW, tmp_path / "files-20270110-193000.tar.gz"]
    for bad, failed in (("1", True), ("0", False)):
        for file in files:
            file.write_bytes(b"1")
            subprocess.run(["sh", str(SCRIPT), str(file)], check=True, env={**os.environ, "PATH": f"{tools}:{os.environ['PATH']}", "BAD": bad})
        assert ((tmp_path / "OFFSITE_FAILED").exists(), (tmp_path / "OFFSITE_OK").exists()) == (failed, not failed)


def test_the_admin_sees_the_copy_only_once_it_was_tried(tmp_path):
    now = datetime.now(timezone.utc)
    (tmp_path / "LAST_OK").write_text("")
    assert read_backup(str(tmp_path), now)["offsite"] is None
    (tmp_path / "OFFSITE_FAILED").write_text("")
    assert read_backup(str(tmp_path), now)["offsite"] == {"ready": False, "lastAt": None}
    (tmp_path / "OFFSITE_FAILED").unlink()
    (tmp_path / "OFFSITE_OK").write_text("")
    assert read_backup(str(tmp_path), now)["offsite"]["ready"] is True
    late = read_backup(str(tmp_path), now + timedelta(hours=27))
    assert late["offsite"]["ready"] is False
    machine = {"disk": {"ready": True}, "backup": {"ready": True, "offsite": late["offsite"]}, "unreachable": ["yhcpower.com"]}
    assert problems(machine) == ["异地备份没有按时完成", "网站 yhcpower.com 打不开"]
    assert problems({"disk": {"ready": True}, "backup": None}) == []


def test_another_site_is_reported_only_after_two_silent_tries():
    assert watched_addresses({"YHCPOWER_WATCH_ADDRESSES": " https://a.example/health/ready, http://plain.example ,"}) == ["https://a.example/health/ready"]
    assert watched_addresses({}) == []
    answers = iter([False, True, False, False, True])
    assert unreachable(["https://a.example/x", "https://b.example/x", "https://c.example/x"], lambda _: next(answers)) == ["b.example"]
