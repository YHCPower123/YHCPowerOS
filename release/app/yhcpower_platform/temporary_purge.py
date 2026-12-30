"""Deletes the files of temporary projects once their time in the cloud is over.

The database alone decides what has ended (migration 000149): projects without a time limit, projects kept
long term and packages that another project of the same owner still uses are never named here. Runs only where
YHCPOWER_TEMPORARY_PURGE=1 is set, because a deleted file cannot be brought back.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
from pathlib import Path
import stat

from starlette.concurrency import run_in_threadpool

from .database import connect
from .project_retention import SHA

SECONDS = 3600
BATCH = 200
log = logging.getLogger(__name__)


def enabled() -> bool:
    return os.environ.get("YHCPOWER_TEMPORARY_PURGE") == "1"


def plain(info) -> bool:
    return not getattr(info, "st_file_attributes", 0) & 0x400


def owned_folder(path: Path) -> bool:
    """False when it is not there; a link anywhere on the way is refused."""
    for folder in reversed((path, *path.parents)):
        try:
            info = folder.lstat()
        except FileNotFoundError:
            return False
        if not stat.S_ISDIR(info.st_mode) or not plain(info):
            raise OSError("TEMPORARY_PURGE_REDIRECT")
    return True


def remove(path: Path) -> None:
    if not owned_folder(path.parent):
        return
    try:
        info = path.lstat()
    except FileNotFoundError:
        return
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or not plain(info):
        raise OSError("TEMPORARY_PURGE_UNSAFE")
    path.unlink()


def remove_files(repository, owner, project, packages) -> None:
    if any(not SHA.fullmatch(digest) for digest in packages):
        raise ValueError("TEMPORARY_PURGE_INVALID")
    for digest in packages:
        remove(repository.root / str(owner) / f"{digest}.zip")
    remove(repository.visual_path(owner, project))


async def purge(database_url: str, repository) -> int:
    """One round. A project that fails stays listed and is tried again in the next round."""
    connection = await connect(database_url, timeout=5, command_timeout=30)
    removed = 0
    try:
        for owner, project in await connection.fetch("SELECT * FROM public.cloud_temporary_purge_due($1)", BATCH):
            try:
                async with connection.transaction():
                    found = await connection.fetchval("SELECT public.cloud_temporary_purge($1,$2)", owner, project)
                    if found is None:  # Uploaded again or kept in the meantime.
                        continue
                    await run_in_threadpool(remove_files, repository, owner, project, json.loads(found)["packages"])
                removed += 1
            except (OSError, ValueError) as error:
                log.warning("ended project files could not be deleted: %s", type(error).__name__)
    finally:
        await connection.close()
    if removed:
        log.info("deleted the files of %d ended projects", removed)
    return removed


async def run(database_url: str, repository) -> None:
    while True:
        more = False
        try:
            more = await purge(database_url, repository) == BATCH
        except asyncio.CancelledError:
            raise
        except Exception as error:
            log.warning("ended projects could not be read: %s", type(error).__name__)
        await asyncio.sleep(1 if more else SECONDS)
