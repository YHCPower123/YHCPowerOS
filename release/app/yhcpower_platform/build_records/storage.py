"""Where the contents of the files of 工程记录 lie: in the site's own private bucket (系统配置 → 对象存储) when there is one,
otherwise in a folder on the data disk. The database keeps only what a file is and its place.

A file is named by its sha256, so the same file is kept once in a place. It is a copy on its way to the user's own computer;
clearing.py says when it goes.
Files are handed out by the server, which knows who may see them; no address of the bucket is given to anybody."""
from __future__ import annotations

import asyncio
import hashlib
import logging
import os
from pathlib import Path
import re
from uuid import uuid4

from ..object_storage import ObjectStorage, StorageError

LOG = logging.getLogger(__name__)
FOLDER = "YHCPOWER_BUILD_FILES_DIR"
DISK = "DISK"
IN_BUCKET = "build-records/{}/{}"
SHA256 = re.compile(r"[0-9a-f]{64}")


class ContentError(Exception):
    """The content cannot be kept or read now."""


def _path(sha256: str) -> Path:
    folder = os.environ.get(FOLDER)
    if not folder or not SHA256.fullmatch(sha256):
        raise ContentError("FOLDER")
    return Path(folder) / sha256[:2] / sha256


def _write(sha256: str, data: bytes) -> None:
    path = _path(sha256)
    if path.is_file() and path.stat().st_size == len(data):
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f"{sha256}.{uuid4().hex}.partial")
    try:
        with open(temporary, "wb") as file:
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def place_now() -> str:
    """Where a new file goes: DISK, or region/bucket."""
    storage = ObjectStorage.configured()
    return storage.place if storage else DISK


def _bucket(place: str) -> ObjectStorage:
    """The bucket a file was put into, also after the site was given another one."""
    storage = ObjectStorage.configured()
    if storage is None:
        raise ContentError("BUCKET")
    region, _, bucket = place.partition("/")
    return storage if storage.place == place else ObjectStorage({**storage.value, "region": region, "bucket": bucket})


async def keep(place: str, sha256: str, data: bytes) -> None:
    try:
        if place == DISK:
            await asyncio.to_thread(_write, sha256, data)
        else:
            await _bucket(place).put_bytes(IN_BUCKET.format(sha256[:2], sha256), data)
    except (OSError, StorageError, ContentError) as error:
        LOG.warning("build records: a file was not kept: %s %s", type(error).__name__, error if isinstance(error, (StorageError, ContentError)) else "")
        raise ContentError("KEEP") from None


async def remove(place: str, sha256: str) -> None:
    """Only for clearing.py, which knows that no entry needs the content any more."""
    try:
        if place == DISK:
            await asyncio.to_thread(_path(sha256).unlink, missing_ok=True)
        else:
            await _bucket(place).remove(IN_BUCKET.format(sha256[:2], sha256))
    except (OSError, StorageError) as error:
        raise ContentError(type(error).__name__) from None


async def fetch(place: str, sha256: str) -> bytes:
    """The content, checked against its name."""
    try:
        data = await asyncio.to_thread(_path(sha256).read_bytes) if place == DISK else await _bucket(place).get(IN_BUCKET.format(sha256[:2], sha256))
    except (OSError, StorageError, ContentError) as error:
        LOG.warning("build records: a file could not be read: %s %s", type(error).__name__, error if isinstance(error, (StorageError, ContentError)) else "")
        raise ContentError("FETCH") from None
    if hashlib.sha256(data).hexdigest() != sha256:
        LOG.warning("build records: a file is not what was kept")
        raise ContentError("DAMAGED")
    return data
