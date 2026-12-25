"""Large published answers, prepared once per publication and sent as they are.

The JSON is written and compressed when the first reader asks after a publication. Everyone after that gets the same
bytes, and a reader who already holds them is told so in a few bytes. Who may read is decided before this, on every request.
"""
import asyncio
from collections.abc import Awaitable, Callable
import gzip
from hashlib import sha256
import json

from fastapi import Request, Response
from fastapi.encoders import jsonable_encoder

from .catalog_runtime.revision_cache import RevisionCache


def encode(value) -> tuple[bytes, str]:
    text = json.dumps(jsonable_encoder(value), ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    content = gzip.compress(text.encode(), compresslevel=6, mtime=0)
    return content, '"' + sha256(content).hexdigest()[:32] + '"'


class PublishedAnswers:
    """Keeps answers while the service's `mark` stands. Only a service on the real database has marks to go by."""

    def __init__(self, service, mark: str, *, size: int):
        keeps = getattr(service, "keeps_published_reads", None)
        self._kept = RevisionCache(getattr(service, mark), size=size) if keeps and keeps() else None

    async def respond(self, request: Request, key, compute: Callable[[], Awaitable], headers: dict | None = None) -> Response:
        async def prepare():
            return await asyncio.to_thread(encode, await compute())

        content, tag = await (self._kept.get(key, prepare) if self._kept else prepare())
        headers = {"Cache-Control": "private, no-cache", "Vary": "Accept-Encoding", **(headers or {}), "ETag": tag}
        if tag in [value.strip() for value in request.headers.get("if-none-match", "").split(",")]:
            return Response(status_code=304, headers=headers)
        if "gzip" in request.headers.get("accept-encoding", "").lower():
            return Response(content, media_type="application/json", headers={**headers, "Content-Encoding": "gzip"})
        return Response(gzip.decompress(content), media_type="application/json", headers=headers)
