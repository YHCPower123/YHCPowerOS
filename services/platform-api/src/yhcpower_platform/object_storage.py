"""The site's own bucket at Tencent Cloud (COS), set in 系统配置. It hands out the desktop installers and updates, so that many
downloads at once do not fill the line of the server. The bucket stays private: addresses are signed and end after a while.
With a CDN domain in front of the bucket the visitors get addresses of the CDN, whose traffic costs less.
"""
from __future__ import annotations

import hashlib
import hmac
from pathlib import Path
from time import time
from typing import Callable, Mapping
from urllib.parse import quote
from uuid import uuid4

import httpx

from .site_config import ConfigError, Store

ENDPOINT = "https://{bucket}.cos.{region}.myqcloud.com"
CDN = "https://{}"
TRIAL = "yhcpoweros/check-{}.txt"
BLOCK = 1 << 20


class StorageError(Exception):
    """KEY, BUCKET or NO_ANSWER."""


def _quoted(values: Mapping[str, str]) -> list[tuple[str, str]]:
    return sorted((quote(key.lower(), safe="-_.~"), quote(value, safe="-_.~")) for key, value in values.items())


class ObjectStorage:
    def __init__(self, value: Mapping[str, str]):
        self.identity, self.secret = value["secretId"], value["secretKey"]
        self.place = f"{value['region']}/{value['bucket']}"
        self.address = ENDPOINT.format(**value)
        self.cdn = CDN.format(value["cdnDomain"]) if value.get("cdnDomain") and value.get("cdnKey") else None
        self.cdn_key = value.get("cdnKey", "")

    @classmethod
    def configured(cls) -> "ObjectStorage | None":
        try:
            store = Store.from_environment()
            value = store.read()[1].get("storage") if store else None
        except ConfigError:
            return None
        return cls(value) if value else None

    def signature(self, method: str, name: str, seconds: int, parameters: Mapping[str, str] = {}, headers: Mapping[str, str] = {}) -> str:
        """https://cloud.tencent.com/document/product/436/7778"""
        now = int(time())
        moment = f"{now - 60};{now + seconds}"
        parameters, headers = _quoted(parameters), _quoted(headers)
        joined = lambda rows: "&".join(f"{key}={value}" for key, value in rows)
        names = lambda rows: ";".join(key for key, _ in rows)
        digest = hashlib.sha1(f"{method.lower()}\n/{name}\n{joined(parameters)}\n{joined(headers)}\n".encode()).hexdigest()
        key = hmac.new(self.secret.encode(), moment.encode(), hashlib.sha1).hexdigest()
        value = hmac.new(key.encode(), f"sha1\n{moment}\n{digest}\n".encode(), hashlib.sha1).hexdigest()
        return (f"q-sign-algorithm=sha1&q-ak={self.identity}&q-sign-time={moment}&q-key-time={moment}"
                f"&q-header-list={names(headers)}&q-url-param-list={names(parameters)}&q-signature={value}")

    def link(self, name: str, file_name: str | None, seconds: int) -> str:
        """An address for a visitor. How long one of the CDN is valid is set at the CDN."""
        if self.cdn:
            return self.cdn_link(name)
        parameters = {"response-content-disposition": "attachment; filename*=UTF-8''" + quote(file_name)} if file_name else {}
        own = "&".join(f"{key}={value}" for key, value in _quoted(parameters))
        return f"{self.address}/{name}?{self.signature('GET', name, seconds, parameters).replace(';', '%3B')}&{own}"

    def cdn_link(self, name: str) -> str:
        """Type A of https://cloud.tencent.com/document/product/228/41623, with the usual name `sign`."""
        moment, chance = int(time()), uuid4().hex
        value = hashlib.md5(f"/{name}-{moment}-{chance}-0-{self.cdn_key}".encode(), usedforsecurity=False).hexdigest()
        return f"{self.cdn}/{name}?sign={moment}-{chance}-0-{value}"

    async def _send(self, method: str, name: str, content=None, size: int | None = None, seconds: float = 30, more: Mapping[str, str] = {}) -> httpx.Response:
        headers = {"Host": httpx.URL(self.address).netloc.decode(), **more, **({} if size is None else {"Content-Length": str(size)})}
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(seconds, connect=10)) as client:
                answer = await client.request(method, f"{self.address}/{name}", content=content, headers={
                    **headers, "Authorization": self.signature(method, name, 24 * 60 * 60, headers=headers)})
        except httpx.HTTPError:
            raise StorageError("NO_ANSWER") from None
        if answer.is_success or method == "DELETE" and answer.status_code == 404 and b"NoSuchBucket" not in answer.content:
            return answer
        raise StorageError("BUCKET" if b"NoSuchBucket" in answer.content or answer.status_code == 404 else "KEY" if answer.status_code == 403 else "NO_ANSWER")

    async def put(self, name: str, path: Path, progress: Callable[[int], None] = lambda percent: None, file_name: str | None = None) -> None:
        """`file_name`: what a browser calls the file. The CDN hands on what the bucket says."""
        size, value, sent = path.stat().st_size, hashlib.md5(usedforsecurity=False), 0

        async def content():
            nonlocal sent
            with open(path, "rb") as file:
                while block := file.read(BLOCK):
                    value.update(block)
                    sent += len(block)
                    progress(sent * 100 // size)
                    yield block
        answer = await self._send("PUT", name, content(), size, 120,
                                  {"Content-Disposition": "attachment; filename*=UTF-8''" + quote(file_name)} if file_name else {})
        if answer.headers.get("etag", "").strip('"').lower() != value.hexdigest():
            raise StorageError("NO_ANSWER")

    async def remove(self, name: str) -> None:
        await self._send("DELETE", name)

    async def check(self) -> str:
        """Writes a small file and takes it away again."""
        name = TRIAL.format(uuid4().hex)
        try:
            await self._send("PUT", name, b"ok", 2)
            try:
                return await self._check_cdn(name) if self.cdn else "OK"
            finally:
                await self.remove(name)
        except StorageError as error:
            return {"KEY": "STORAGE_KEY", "BUCKET": "STORAGE_BUCKET"}.get(str(error), "STORAGE_NO_ANSWER")

    async def _check_cdn(self, name: str) -> str:
        """The CDN must hand out the file with a signature, and refuse it without one."""
        try:
            async with httpx.AsyncClient(timeout=15) as client:
                answer = await client.get(self.cdn_link(name))
                if answer.status_code == 403:
                    return "STORAGE_CDN_KEY"
                if answer.status_code != 200 or answer.content != b"ok":
                    return "STORAGE_CDN_SOURCE"
                return "STORAGE_CDN_OPEN" if (await client.get(f"{self.cdn}/{name}")).status_code == 200 else "OK"
        except httpx.HTTPError:
            return "STORAGE_CDN_NO_ANSWER"
