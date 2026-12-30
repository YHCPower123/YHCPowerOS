"""Pictures, 3D files and lessons of this site for its desktop program.

They are not part of the public program. The installer brings them (desktop_data.py), and a program that is already
installed asks here what has changed since then. Member content never goes through here: the desktop asks for it when
a member opens it.
"""
from __future__ import annotations

import asyncio
import hashlib
import os
from pathlib import Path
import re
from time import monotonic
from typing import Annotated

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .data_supply.build import content_roots
from .data_supply.content import ALLOWED, RETIRED, content_root

PATH = "/api/v2/desktop-content"
OPEN = ("web/models3d", "web/visual-v62")  # what the website itself shows to every visitor; `interior` is for members
LESSONS = "knowledge-v2"
FILE_ID = re.compile(r"[0-9a-f]{32}")
LIST_SECONDS = 60
BATCH_FILES, BATCH_BYTES = 200, 16 << 20


def _files(prefix: str, environment) -> dict[str, Path]:
    """Files that came with a data update go before the site's own copies."""
    found = {}
    for root in (content_roots(environment)[prefix], content_root(prefix)):
        if root and root.is_dir():
            found.update({f"{prefix}/{path.relative_to(root).as_posix()}": path for path in sorted(root.rglob("*")) if path.is_file()})
    return {name: path for name, path in found.items() if ALLOWED.fullmatch(name) and not RETIRED.match(name)}


def models_files(environment=os.environ) -> dict[str, Path]:
    return _files(OPEN[0], environment) | _files(OPEN[1], environment)


def lesson_files(snapshot: dict, environment=os.environ) -> dict[str, Path]:
    """The pictures and demonstrations of the articles that every signed-in user may open."""
    named = set()
    for card in snapshot["cards"]:
        reader = card.get("reader") or {}
        named.add(reader.get("thumbnail"))
        if card.get("visibility", "LOGIN") in ("GUEST", "LOGIN") and card.get("canRead", True):
            named.add(reader.get("image"))
            if demo := (reader.get("demo") or {}).get("path"):
                named |= {demo, "/knowledge-v2/runtime/runtime.js", "/knowledge-v2/runtime/runtime.css"}
    return {name: path for name, path in _files(LESSONS, environment).items() if "/" + name in named}


async def published_models(models3d) -> tuple[dict, dict[str, bytes]]:
    """What the page "3D模型库" published since the program was made, and its files."""
    current = await models3d.current()
    names = {row[key] for row in current["models"] for key in ("file", "thumb") if FILE_ID.fullmatch(row.get(key) or "")}
    files = {}
    for name in sorted(names):
        if (data := await models3d.repository.file(name)) is not None:
            files[f"models-3d/files/{name}"] = data
    return current, files


def shares(environment=os.environ) -> list[dict]:
    """For the page: how much of it this site has."""
    def share(name: str, files: dict[str, Path]) -> dict:
        return {"name": name, "ready": bool(files), "sizeBytes": sum(path.stat().st_size for path in files.values())}
    return [share("产品图片、3D 模型和 3D 场景", models_files(environment)), share("知识库图片", _files(LESSONS, environment))]


class Wanted(BaseModel):
    files: Annotated[list[Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]], Field(min_length=1, max_length=BATCH_FILES)]


class DesktopContent:
    """The list for installed programs. Reading all files takes a moment, so it is kept; a file with the same size and
    time is the same."""

    def __init__(self, knowledge, models3d, environment=os.environ):
        self.knowledge, self.models3d, self.environment = knowledge, models3d, environment
        self.hashes: dict[tuple, str] = {}
        self.kept: tuple[float, dict[str, tuple[Path | str, str, int]]] | None = None
        self.lock = asyncio.Lock()

    def _described(self, files: dict[str, Path]) -> dict[str, tuple[Path, str, int]]:
        before, self.hashes, result = self.hashes, {}, {}
        for name, path in files.items():
            try:
                info = path.stat()
                key = str(path), info.st_size, info.st_mtime_ns
                self.hashes[key] = before.get(key) or hashlib.sha256(path.read_bytes()).hexdigest()
            except OSError:  # replaced by an update at this moment
                continue
            result[name] = path, self.hashes[key], info.st_size
        return result

    async def files(self) -> dict[str, tuple[Path | str, str, int]]:
        async with self.lock:
            if self.kept is None or monotonic() - self.kept[0] > LIST_SECONDS:
                snapshot = await self.knowledge.snapshot(True)
                files = await asyncio.to_thread(lambda: self._described(models_files(self.environment) | lesson_files(snapshot, self.environment)))
                if self.models3d:
                    for name, data in (await published_models(self.models3d))[1].items():
                        files[name] = name.rsplit("/", 1)[1], hashlib.sha256(data).hexdigest(), len(data)
                self.kept = monotonic(), files
            return self.kept[1]

    async def read(self, source: Path | str) -> bytes:
        return await asyncio.to_thread(source.read_bytes) if isinstance(source, Path) else await self.models3d.repository.file(source)


def create_desktop_content_router(content: DesktopContent, access_gate) -> APIRouter:
    router = APIRouter()

    @router.get(PATH, include_in_schema=False)
    async def listed(request: Request, response: Response):
        await access_gate.require_platform_subject(request)
        response.headers["Cache-Control"] = "private, no-store"
        return {"files": [{"name": name, "sha256": sha, "sizeBytes": size} for name, (_, sha, size) in (await content.files()).items()]}

    @router.post(PATH, include_in_schema=False)
    async def files(request: Request, wanted: Wanted):
        """The files one after the other, in the order asked for. The desktop knows their sizes and checks each."""
        await access_gate.require_platform_subject(request)
        known = {sha: (source, size) for source, sha, size in (await content.files()).values()}
        if any(sha not in known for sha in wanted.files):
            raise HTTPException(409, "DESKTOP_CONTENT_CHANGED")
        total = sum(known[sha][1] for sha in wanted.files)
        if total > BATCH_BYTES and len(wanted.files) > 1:
            raise HTTPException(422, "DESKTOP_CONTENT_TOO_MUCH")

        async def body():
            for sha in wanted.files:
                yield await content.read(known[sha][0])
        return StreamingResponse(body(), headers={"Content-Length": str(total), "Cache-Control": "private, no-store",
                                                  "X-Content-Type-Options": "nosniff"}, media_type="application/octet-stream")

    return router
