"""The site that takes data in: the admin page 数据更新 and the work behind it.

Everything is loaded and compared first; only then is anything put in. Pictures and 3D files go to a folder of their
own beside the program, so that program updates and data updates never touch each other.
"""
from __future__ import annotations

import asyncio
from base64 import b64decode, b64encode
from datetime import datetime, timedelta, timezone
import gzip
import hashlib
import json
import logging
import os
from pathlib import Path
import re
from typing import Annotated, Literal

import asyncpg
from fastapi import APIRouter, HTTPException, Request, Response
import httpx
from pydantic import BaseModel, ConfigDict, Field

from ..admin_staff.routes import person_of
from ..database import connect
from ..site_config import Store
from .apply import NeedsUpdate, apply_part, publish
from .build import CLIMATE_FOLDER, FORMAT, climate_root, content_roots
from .content import ALLOWED, FOLDER as CONTENT
from .issuer import CODE, PREFIX
from .kinds import BY_KEY, CHOICES, EVERYONE, KINDS, SCOPE, loads

LOG = logging.getLogger(__name__)
ADMIN = "/api/v2/admin/data-updates"
SOURCE = "https://yhcpower.com"
CLIMATE_PATH = re.compile(CLIMATE_FOLDER + r"/[0-9a-f]{64}\.json\.gz")
PURPOSE = b"yhcpower-data-code-v1"
MAX_PART, MAX_FILE = 200 * 1024 ** 2, 200 * 1024 ** 2
AT_ONCE, TRIES = 4, 4
DAY = timedelta(hours=24)

MESSAGES = {
    "DATA_CODE_UNKNOWN": "授权码不对，请核对后重新填写。",
    "DATA_GRANT_STOPPED": "这个授权已经停用，请联系数据提供方。现有的数据照常使用。",
    "DATA_GRANT_EXPIRED": "更新服务已经到期，请联系数据提供方续期。现有的数据照常使用。",
    "DATA_LIMIT_TODAY": "今天的下载次数或流量已经用完，请明天再试。已经下载的部分会保留。",
    "DATA_NOT_READY": "对方正在准备数据，请过十分钟再试。",
    "DATA_NOT_IN_GRANT": "下载过程中对方更新了数据，请再点一次更新。",
}
UNREACHABLE = "连不上数据服务器，请稍后再试。什么都没有改动。"
INCOMPLETE = "有文件没有下载完整，或者和发布的不一样，没有装入。请再点一次更新，已经下载好的不会重新下载。"
NOT_STORED = "数据没有装入成功，原来的数据没有改动。请稍后再试，如果反复出现，请联系技术支持。"
INTERRUPTED = "更新过程中程序重新启动了，请再点一次更新。已经装入的数据可以正常使用。"


class Failed(Exception):
    """A reason the owner can read."""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class CodeFile:
    """The licence code, encrypted with the key of this site like the settings in 系统配置."""

    def __init__(self, store: Store | None):
        self.store = store
        self.path = store.path.with_name("data-code.json") if store else None

    def read(self) -> str | None:
        try:
            sealed = json.loads(self.path.read_text(encoding="ascii")) if self.path else None
            return self.store._cipher().decrypt(b64decode(sealed["nonce"]), b64decode(sealed["data"]), PURPOSE).decode() if sealed else None
        except Exception:  # Missing, or sealed with another key: it has to be entered again.
            return None

    def save(self, code: str | None) -> None:
        if self.path is None:
            raise HTTPException(503, "DATA_CODE_NOT_SAVED")
        try:
            if code is None:
                self.path.unlink(missing_ok=True)
                return
            nonce = os.urandom(12)
            data = self.store._cipher().encrypt(nonce, code.encode(), PURPOSE)
            temporary = self.path.with_suffix(".new")
            with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="ascii") as file:
                json.dump({"nonce": b64encode(nonce).decode(), "data": b64encode(data).decode()}, file)
            os.replace(temporary, self.path)
        except OSError:
            raise HTTPException(503, "DATA_CODE_NOT_SAVED") from None


class Source:
    """The other side, over HTTPS."""

    def __init__(self, address: str, code: str | None, site: str, *, client: httpx.AsyncClient | None = None):
        headers = {**({"Authorization": f"Bearer {code}"} if code else {}), "X-YHCPower-Site": site, "User-Agent": "YHCPowerOS-data"}
        self.address, self.headers = address, headers
        self.client = client or httpx.AsyncClient(timeout=httpx.Timeout(60, connect=15), follow_redirects=False)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        await self.client.aclose()

    @staticmethod
    def refusal(response, body: bytes = b"") -> Failed:
        try:
            reason = json.loads(body or response.content).get("detail", "")
        except (ValueError, AttributeError, httpx.HTTPError):
            reason = ""
        return Failed(MESSAGES.get(reason, UNREACHABLE))

    async def manifest(self) -> dict:
        try:
            response = await self.client.get(self.address + PREFIX + "/manifest", headers=self.headers)
            if response.status_code != 200:
                raise self.refusal(response)
            value = response.json()
            if value["format"] != FORMAT:
                raise Failed("数据的格式比本站的程序新，请先更新系统，再更新数据。")
            for part in value["parts"]:
                if not re.fullmatch(r"[0-9a-f]{64}", part["sha256"]) or not 0 < part["bytes"] <= MAX_PART or not re.fullmatch(SCOPE, part["province"]):
                    raise ValueError
            return value
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            raise Failed(UNREACHABLE) from None

    async def load(self, what: Literal["parts", "files"], sha256: str, size: int, path: Path, arrived) -> None:
        """One file, complete and identical to what was announced, or an error."""
        last = Failed(INCOMPLETE)
        for attempt in range(TRIES):
            temporary, got = path.with_name(path.name + ".part"), 0
            try:
                seen = hashlib.sha256()
                async with self.client.stream("GET", f"{self.address}{PREFIX}/{what}/{sha256}", headers=self.headers) as response:
                    if response.status_code != 200:
                        body = await response.aread()
                        raise self.refusal(response, body) if response.status_code < 500 else httpx.TransportError("busy")
                    with temporary.open("wb") as file:
                        async for block in response.aiter_raw():
                            got += len(block)
                            arrived(len(block))
                            if got > size:
                                raise httpx.TransportError("too long")
                            seen.update(block)
                            file.write(block)
                        file.flush()
                        os.fsync(file.fileno())
                if got == size and seen.hexdigest() == sha256:
                    os.replace(temporary, path)
                    return
                raise httpx.TransportError("different")
            except httpx.HTTPError:
                arrived(-got)
                temporary.unlink(missing_ok=True)
                await asyncio.sleep(2 ** attempt)
        raise last


def same(path: Path, sha256: str, size: int) -> bool:
    try:
        return path.is_file() and path.stat().st_size == size and hashlib.sha256(path.read_bytes()).hexdigest() == sha256
    except OSError:
        return False


class Receiver:
    def __init__(self, url: str, folder: Path, content: Path, *, site: str = "", store: Store | None = None, climate: Path | None = None, roots=None, source=Source):
        self.url, self.folder, self.content, self.site = url, folder, content, site
        self.code = CodeFile(store)
        self.climate, self.roots, self.source = climate or climate_root(), roots if roots is not None else content_roots(), source
        self.job: dict | None = None
        self.task: asyncio.Task | None = None

    async def run_sql(self, action):
        connection = await connect(self.url, timeout=5, command_timeout=600)
        try:
            return await action(connection)
        finally:
            await connection.close()

    async def state(self) -> dict:
        value = await self.run_sql(lambda c: c.fetchval("SELECT state FROM public.data_supply_state"))
        return json.loads(value) if isinstance(value, str) else value or {}

    async def keep(self, **values) -> None:
        await self.run_sql(lambda c: c.execute("UPDATE public.data_supply_state SET state=state||$1::jsonb", json.dumps(values, ensure_ascii=False)))

    @property
    def running(self) -> bool:
        return self.task is not None and not self.task.done()

    def begin(self, by: str, overwrite: frozenset[str] = frozenset()) -> None:
        self.job = {"state": "RUNNING", "step": "CHECK", "by": by, "startedAt": now(), "received": 0, "total": 0, "put": 0, "parts": 0, "message": None, "counts": None}
        self.task = asyncio.create_task(self._work(overwrite))

    async def _work(self, overwrite: frozenset[str]) -> None:
        job, state = self.job, await self.state()
        try:
            await self.keep(job=job)
            async with self.source(state.get("address") or SOURCE, self.code.read(), self.site) as source:
                manifest = await source.manifest()
                await self.keep(grant={key: manifest[key] for key in ("name", "sample", "expiresOn", "kinds", "provinces", "names", "country", "builtAt")}, checkedAt=now())
                parts = await self._load(source, manifest, overwrite)
            job["step"], job["parts"] = "PUT", len(parts)
            job["counts"] = await self._put(parts, overwrite)
            job.update(state="DONE", finishedAt=now())
            await self.keep(job=job, succeededAt=now(), auto=state.get("auto", True))
        except Failed as error:
            job.update(state="FAILED", message=str(error), finishedAt=now())
        except NeedsUpdate:
            job.update(state="FAILED", message="数据里有本站的程序还不认识的内容，请先更新系统，再更新数据。原来的数据没有改动。", finishedAt=now())
        except Exception as error:
            LOG.exception("data update failed: %s", type(error).__name__)
            job.update(state="FAILED", message=NOT_STORED if job["step"] == "PUT" else UNREACHABLE, finishedAt=now())
        if job["state"] == "FAILED":
            try:
                await self.keep(job=job)
            except (asyncpg.PostgresError, OSError, TimeoutError):
                LOG.warning("data update result not saved")

    async def _load(self, source: Source, manifest: dict, overwrite: frozenset[str]) -> list[tuple[dict, Path]]:
        """The parts that differ from what is here, with every file they need in place."""
        job = self.job
        rows = await self.run_sql(lambda c: c.fetch("SELECT kind,province,sha256 FROM public.data_supply_part"))
        here = {(row["kind"], row["province"]): row["sha256"] for row in rows}
        order = [kind.key for kind in KINDS]
        wanted = sorted((part for part in manifest["parts"] if part["kind"] in BY_KEY and (part["kind"] in overwrite or here.get((part["kind"], part["province"])) != part["sha256"])),
                        key=lambda part: (order.index(part["kind"]), part["province"] != EVERYONE, part["province"]))  # Defaults before the suites that quote them.
        job.update(step="DOWNLOAD", total=sum(part["bytes"] + part["fileBytes"] for part in wanted))
        self.folder.mkdir(parents=True, exist_ok=True)
        gate = asyncio.Semaphore(AT_ONCE)

        def arrived(size: int) -> None:
            job["received"] += size

        async def fetch(what, sha256, size, path):
            async with gate:
                if await asyncio.to_thread(same, path, sha256, size):
                    arrived(size)
                else:
                    await source.load(what, sha256, size, path, arrived)

        async def together(tasks):
            tasks = [asyncio.create_task(task) for task in tasks]
            try:
                await asyncio.gather(*tasks)
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)

        result = [(part, self.folder / f"{part['sha256']}.gz") for part in wanted]
        await together([fetch("parts", part["sha256"], part["bytes"], path) for part, path in result])
        files = {}
        for part, path in result:
            for row in (await asyncio.to_thread(self._read, path))["files"]:
                files[row["path"]] = (row["sha256"], row["bytes"], self._place(part["kind"], row))
        for _, _, path in files.values():
            path.parent.mkdir(parents=True, exist_ok=True)
        shipped = lambda name: next((root / name[len(prefix) + 1:] for prefix, root in self.roots.items() if name.startswith(prefix + "/")), None)

        async def place(name, sha256, size, path):
            # The program may come with the same file.
            if (own := shipped(name)) is not None and own != path and await asyncio.to_thread(same, own, sha256, size):
                path.unlink(missing_ok=True)
                arrived(size)
            else:
                await fetch("files", sha256, size, path)
        await together([place(name, *row) for name, row in files.items()])
        for old in self.folder.glob("*"):
            if old not in {path for _, path in result}:
                old.unlink(missing_ok=True)
        return result

    @staticmethod
    def _read(path: Path) -> dict:
        with gzip.open(path, "rb") as file:
            return loads(file.read())

    def _place(self, kind: str, row: dict) -> Path:
        name, size = row["path"], row["bytes"]
        if not isinstance(size, int) or not 0 <= size <= MAX_FILE or not re.fullmatch(r"[0-9a-f]{64}", row["sha256"]):
            raise Failed(INCOMPLETE)
        if kind == "climate" and CLIMATE_PATH.fullmatch(name):
            return self.climate / name.split("/")[1]
        if ALLOWED.fullmatch(name) and any(name.startswith(prefix + "/") for prefix in BY_KEY[kind].files):
            return self.content / name
        raise Failed(INCOMPLETE)

    async def _put(self, parts, overwrite: frozenset[str]) -> dict[str, int]:
        counts = dict.fromkeys(("added", "changed", "same", "removed", "kept"), 0)
        try:
            for part, path in parts:
                value = await asyncio.to_thread(self._read, path)
                if (value["kind"], value["province"]) != (part["kind"], part["province"]):
                    raise Failed(INCOMPLETE)
                done = await self.run_sql(lambda c: apply_part(c, value, part["sha256"], overwrite=part["kind"] in overwrite))
                for name in counts:
                    counts[name] += getattr(done, name)
                self.job["put"] += 1
                path.unlink(missing_ok=True)
        finally:
            await self.run_sql(publish)
        return counts

    async def watch(self, stop: asyncio.Event, every: float = 1800) -> None:
        """Finishes what a restart interrupted, then looks once a day."""
        first = True
        while not stop.is_set():
            try:
                state = await self.state()
                if first:
                    await self.run_sql(publish)
                    if (state.get("job") or {}).get("state") == "RUNNING" and not self.running:
                        await self.keep(job={**state["job"], "state": "FAILED", "message": INTERRUPTED, "finishedAt": now()})
                    first = False
                started = (state.get("job") or {}).get("startedAt")
                if state.get("succeededAt") and state.get("auto", True) and not self.running and datetime.now(timezone.utc) - datetime.fromisoformat(started) > DAY:
                    self.begin("自动更新")
            except Exception as error:
                LOG.warning("data update check failed: %s", type(error).__name__)
            try:
                await asyncio.wait_for(stop.wait(), every)
            except TimeoutError:
                pass

    async def view(self) -> dict:
        state = await self.state()
        parts = await self.run_sql(lambda c: c.fetch("SELECT kind,province,kept,received_at FROM public.data_supply_part ORDER BY kind,province"))
        code = self.code.read()
        grant = state.get("grant") or {}
        names, country = grant.get("names", {}), grant.get("country", {})
        groups = []

        def group(scopes) -> list[dict]:
            """The countries and, where only some provinces came, their names."""
            found: dict[str, list] = {}
            for scope in scopes:
                if scope != EVERYONE:
                    listed = found.setdefault(country.get(scope, scope[:2]), [])
                    if scope in country:
                        listed.append(names.get(scope, scope))
            return [{"name": names.get(code, code), "provinces": listed} for code, listed in found.items()]
        for kind in KINDS:
            rows = [row for row in parts if row["kind"] == kind.key]
            if rows:
                groups.append({"key": kind.key, "title": kind.title, "places": group(row["province"] for row in rows),
                               "kept": sum(row["kept"] for row in rows), "receivedAt": max(row["received_at"] for row in rows).isoformat()})
        return {"address": state.get("address") or SOURCE, "hint": code[-4:] if code else None, "auto": state.get("auto", True), "succeededAt": state.get("succeededAt"),
                "checkedAt": state.get("checkedAt"), "grant": state.get("grant"), "job": self.job or state.get("job"), "received": groups,
                "kinds": [{"key": kind.key, "title": kind.title, "text": kind.text, "regional": kind.regional} for kind in CHOICES]}


class SourceBody(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    address: Annotated[str, Field(pattern=r"^https://[A-Za-z0-9.-]{1,253}(:[0-9]{1,5})?/?$")]
    code: Annotated[str | None, Field(max_length=80)] = None  # Left out: stays as it is. Empty: back to the sample.


class AutoBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    auto: bool


class RunBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    overwrite: Annotated[list[str], Field(max_length=10)] = []


def create_receiver_router(receiver: Receiver | None, *, issuing: bool) -> APIRouter:
    router = APIRouter(prefix=ADMIN)

    async def view(response: Response) -> dict:
        response.headers["Cache-Control"] = "no-store"
        if issuing:
            return {"issuing": True}
        try:
            return {"issuing": False, **await receiver.view()}
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "DATA_SUPPLY_STORAGE_UNAVAILABLE") from None

    def ready() -> None:
        if issuing or receiver is None:
            raise HTTPException(404, "DATA_UPDATE_OFF")
        if receiver.running:
            raise HTTPException(409, "DATA_UPDATE_RUNNING")

    @router.get("")
    async def read(request: Request, response: Response):
        person_of(request)
        if receiver is None and not issuing:
            raise HTTPException(503, "DATA_UPDATE_OFF")
        return await view(response)

    @router.put("/source")
    async def source(request: Request, response: Response, body: SourceBody):
        person_of(request)
        ready()
        if body.code is not None:
            code = "".join(body.code.split()).upper()
            if code and not CODE.fullmatch(code):
                raise HTTPException(422, "DATA_CODE_FORMAT")
            receiver.code.save(code or None)
        await receiver.keep(address=body.address.rstrip("/").lower())
        return await view(response)

    @router.put("/auto")
    async def auto(request: Request, response: Response, body: AutoBody):
        person_of(request)
        await receiver.keep(auto=body.auto)
        return await view(response)

    @router.post("/run")
    async def run(request: Request, response: Response, body: RunBody):
        person = person_of(request)
        ready()
        if set(body.overwrite) - set(BY_KEY):
            raise HTTPException(422, "DATA_KIND_UNKNOWN")
        receiver.begin(person.name[:80], frozenset(body.overwrite))
        return await view(response)

    return router


def from_environment(url: str, environment=os.environ) -> Receiver | None:
    content = environment.get(CONTENT)
    if not content:
        return None
    site = environment.get("YHCPOWER_PRODUCT_WEB_ORIGIN") or environment.get("YHCPOWER_WECHAT_LOGIN_ORIGIN") or ""
    return Receiver(url, Path(content) / ".incoming", Path(content), site=site, store=Store.from_environment(environment))
