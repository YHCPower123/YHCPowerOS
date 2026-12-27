"""A second copy of the daily backup, kept away from this server: in the site's own bucket (系统配置 → 对象存储).

Run by the daily backup on the server, which cannot read the storage key itself:

    docker exec -i yhc-site python -m yhcpower_platform.backup_copy <file name> <bytes> < <file>

The bucket is private and nothing here makes an address for a copy. Copies older than the kept days are removed.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import hashlib
import re
import sys

import httpx

from .object_storage import ObjectStorage, StorageError

FOLDER = "backups/"
NAME = re.compile(r"(database-(\d{8})-\d{6}\.dump|files-(\d{8})-\d{6}\.tar\.gz)")
# Large files that seldom change (climate files, pictures, 3D models). Only the newest one is kept, however old.
STATIC = re.compile(r"static-\d{8}-\d{6}\.tar\.gz")
BLOCK = 1024 * 1024
KEEP_DAYS = 30


def old(names: list[str], today, keep_days: int) -> list[str]:
    """Daily copies made before the kept days, and every large archive but the newest. Anything this program did not name is left alone."""
    limit = (today - timedelta(days=keep_days)).strftime("%Y%m%d")
    ours = [name.removeprefix(FOLDER) for name in names if name.startswith(FOLDER)]
    newest = max((name for name in ours if STATIC.fullmatch(name)), default=None)
    return [FOLDER + name for name in ours if (found := NAME.fullmatch(name)) and (found[2] or found[3]) < limit
            or STATIC.fullmatch(name) and name != newest]


async def copy(storage: ObjectStorage, name: str, size: int, source, *, keep_days: int = KEEP_DAYS, today=None, client=None) -> list[str]:
    """Send one file, check that all of it arrived, then remove what is too old. Returns the removed names."""
    if not (NAME.fullmatch(name) or STATIC.fullmatch(name)) or size <= 0:
        raise ValueError("name")
    digest, sent = hashlib.md5(usedforsecurity=False), 0

    async def content():
        nonlocal sent
        while block := await asyncio.to_thread(source.read, BLOCK):
            digest.update(block)
            sent += len(block)
            yield block

    host = httpx.URL(storage.address).netloc.decode()
    async with client or httpx.AsyncClient(timeout=httpx.Timeout(600, connect=10)) as http:
        async def call(method, target, parameters=None, **more):
            headers = {"Host": host, **more.pop("headers", {})}
            answer = await http.request(method, f"{storage.address}/{target}", params=parameters, headers={
                **headers, "Authorization": storage.signature(method, target, 3600, parameters or {}, headers)}, **more)
            if not (answer.is_success or method == "DELETE" and answer.status_code == 404):
                raise StorageError("BUCKET" if answer.status_code == 404 else "KEY" if answer.status_code == 403 else "NO_ANSWER")
            return answer

        try:
            answer = await call("PUT", FOLDER + name, content=content(), headers={"Content-Length": str(size)})
        except httpx.HTTPError:
            raise StorageError("NO_ANSWER") from None
        if sent != size or answer.headers.get("etag", "").strip('"').lower() != digest.hexdigest():
            raise StorageError("INCOMPLETE")
        removed = []
        try:
            listing = (await call("GET", "", {"prefix": FOLDER, "max-keys": "1000"})).text
            for key in old(re.findall(r"<Key>([^<]+)</Key>", listing), today or datetime.now(timezone.utc).date(), keep_days):
                await call("DELETE", key)
                removed.append(key)
        except (StorageError, httpx.HTTPError):
            pass  # The new copy is safe; old ones go next time.
        return removed


REASONS = {"KEY": "对象存储的密钥不能写入这个存储桶", "BUCKET": "找不到存储桶", "NO_ANSWER": "对象存储没有回应", "INCOMPLETE": "没有传完整"}


def main(arguments=None) -> int:
    arguments = sys.argv[1:] if arguments is None else arguments
    if len(arguments) != 2 or not arguments[1].isdigit():
        print("用法：python -m yhcpower_platform.backup_copy <文件名> <字节数> < 文件", file=sys.stderr)
        return 64
    storage = ObjectStorage.configured()
    if storage is None:
        print("还没有设置对象存储：请先在总后台“系统配置”的“对象存储”里填写", file=sys.stderr)
        return 3
    try:
        removed = asyncio.run(copy(storage, arguments[0], int(arguments[1]), sys.stdin.buffer))
    except ValueError:
        print("不是每日备份的文件名", file=sys.stderr)
        return 64
    except StorageError as error:
        print("异地备份没有成功：" + REASONS.get(str(error), "对象存储没有回应"), file=sys.stderr)
        return 1
    print(f"已存到对象存储 {FOLDER}{arguments[0]}" + (f"，清理了 {len(removed)} 份过期的" if removed else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
