"""The admin page "多端生成管理": the desktop installer of this site, and the addresses for its mini program.

The updater on the host brings one signed program that serves every site and carries no base data. This module adds
the address, name and logo of this site, on request also its base data and the example curves of the simulator, and
packs the installer: no compiling here. A finished package waits for the owner, who publishes it to the site's own
download page. The same package updates the programs that are already installed.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import hashlib
import hmac
from io import BytesIO
import json
import logging
import os
from pathlib import Path
import re
import secrets
import shutil
import sys
from time import monotonic, time
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse, StreamingResponse
from PIL import Image
from pydantic import BaseModel, ConfigDict, Field

from . import site_identity
from .admin_staff.policy import Person
from .admin_staff.routes import person_of
from .desktop_content import shares
from .desktop_package import Problem, pack, update_files
from .mini_program import MiniProgram
from .site_brand import BRAND, SHIPPED
from .system_settings.models import SystemSettingsError
from .system_update import Updater

PREFIX = "/api/v2/admin/clients"
DOWNLOAD = "/api/v2/desktop-installer/"  # every gateway hands /api/ to the site; other addresses each need a rule there
UPDATE = "/api/v2/desktop-update"
WITH_DATA = (0, 1, 99)  # Older programs refuse a package with data.
# The curves behind the two example sites on the energy page. They are not part of the public program: the owner adds
# them once. The desktop checks the same values (build.rs).
SAMPLE = {"public-4.dat.gz": "e0e57aa21f3995dd080c139d83202f78afc64cdfd99557e53c707760db28b3aa",
          "reference.gz": "0cec958d370e34a4d322da4017a9b25f1170bf405488db6aceb610f6f3370c6a"}
LANGUAGES = ({"code": "zh-CN", "name": "中文", "ready": True}, {"code": "en", "name": "英文", "ready": False},
             {"code": "vi", "name": "越南语", "ready": False})  # Only the ones that the desktop program speaks are ready.
HOLDINGS_SECONDS = 60
SAMPLE_BYTES = 1 << 20
# Belongs to "全部" only. Neither exists yet. What only members may open is never packed.
ADVANCED = ({"code": "KNOWLEDGE", "name": "高级知识库", "ready": False}, {"code": "SCENES", "name": "高级 3D 场景", "ready": False})
LINK_SECONDS = 2 * 60 * 60
RELEASE = ("version", "sizeBytes", "sha256")  # the part of the download settings that describes the installer
FOLLOW_SECONDS, WAIT_SECONDS = 2, 60 * 60
AUTOMATIC_SECONDS, RETRY_SECONDS = 5 * 60, 6 * 60 * 60


def moment() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _logo(program: Path) -> bytes:
    """The site's logo, or the shipped icon."""
    if BRAND.logo:
        return BRAND.logo
    output = BytesIO()
    with Image.open(program / "icon.ico") as icon:
        icon.convert("RGBA").save(output, "PNG")
    return output.getvalue()


def site_files(environment: str, program: Path) -> dict[str, bytes]:
    """What makes the general program the program of this site; the desktop reads both files at its start."""
    site = {"schemaVersion": 1, "origin": site_identity.ORIGIN, "environment": environment, "name": BRAND.name or SHIPPED}
    return {".oem/site.json": json.dumps(site, ensure_ascii=False).encode(), ".oem/logo.png": _logo(program)}


def _number(version: dict | None) -> tuple[int, ...]:
    return tuple(map(int, re.findall(r"\d+", (version or {}).get("version") or "")))


def _mark(files: dict[str, bytes]) -> str:
    return hashlib.sha256(b"\0".join(files.values())).hexdigest()


class Options(BaseModel):
    """What the installer carries."""
    model_config = ConfigDict(extra="forbid")
    data: Literal["NONE", "PROVINCE", "ALL"] = "NONE"  # PROVINCE: the hours of a district come when it is used
    countries: list[str] = Field([], max_length=20)
    language: Literal["zh-CN"] = "zh-CN"
    simulator: bool = False


class DesktopPackages:
    """The packages of this site and which of them the download page offers. Every process reads the same file."""

    def __init__(self, folder: str | os.PathLike | None):
        self.base = Path(folder) if folder else None

    def state(self) -> dict:
        try:
            value = json.loads((self.base / "state.json").read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            value = {}
        return {"packages": value.get("packages", []), "published": value.get("published"), "automatic": value.get("automatic", True),
                "options": Options(**value.get("options", {})).model_dump()}

    def save(self, state: dict) -> None:
        """Only the newest package, the published one and the one before it stay on the disk."""
        published = state["published"] or {}
        kept = [row for index, row in enumerate(state["packages"]) if index == 0 or row["id"] in (published.get("package"), published.get("previous"))]
        state = {**state, "packages": kept}
        temporary = self.base / "state.json.new"
        temporary.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
        os.replace(temporary, self.base / "state.json")
        names = {row["id"] + ".zip" for row in kept}
        for file in self.base.glob("*.zip"):
            if file.name not in names:
                file.unlink(missing_ok=True)
                self._list(file.stem).unlink(missing_ok=True)

    def _list(self, identity: str) -> Path:
        return self.base / f"{identity}.files.json"

    def keep_list(self, identity: str, value: dict) -> None:
        self._list(identity).write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")

    def update(self) -> tuple[Path, dict] | None:
        """The package on the download page and its files, for the programs that are already installed."""
        row = self.offered()
        try:
            return row and (self.path(row), json.loads(self._list(row["id"]).read_text(encoding="utf-8")))
        except FileNotFoundError:  # made by an earlier version
            return None

    def sample(self) -> dict[str, Path] | None:
        files = {name: self.base / "sample" / name for name in SAMPLE} if self.base else {}
        return files if files and all(path.is_file() for path in files.values()) else None

    def add_sample(self, name: str, content: bytes) -> None:
        if hashlib.sha256(content).hexdigest() != SAMPLE[name]:
            raise HTTPException(422, "DESKTOP_SAMPLE_INVALID")
        folder = self.base / "sample"
        folder.mkdir(exist_ok=True)
        temporary = folder / f"{name}.new"
        temporary.write_bytes(content)
        os.replace(temporary, folder / name)

    def find(self, state: dict, identity: str | None) -> dict | None:
        row = next((row for row in state["packages"] if row["id"] == identity), None)
        return row if row and self.path(row).is_file() else None

    def path(self, row: dict) -> Path:
        return self.base / (row["id"] + ".zip")

    def offered(self) -> dict | None:
        """The package on the download page."""
        if self.base is None:
            return None
        state = self.state()
        return self.find(state, (state["published"] or {}).get("package"))

    def answer(self, row: dict) -> FileResponse:
        return FileResponse(self.path(row), filename=row["fileName"], media_type="application/zip",
                            headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})

    # An address works for a while. The download page gives it to people who signed in; with `trial` the owner gets
    # one for a package that is not published.
    def _signature(self, identity: str, until: int, trial: bool) -> str:
        file = self.base / "link.key"
        try:
            key = file.read_bytes()
        except FileNotFoundError:
            temporary = self.base / f"link.key.{uuid4().hex}"
            temporary.touch(0o600)
            temporary.write_bytes(secrets.token_bytes(32))
            try:
                os.link(temporary, file)  # Another process may have been first; its key counts.
            except FileExistsError:
                pass
            temporary.unlink()
            key = file.read_bytes()
        return hmac.new(key, f"{identity}:{until}:{int(trial)}".encode(), hashlib.sha256).hexdigest()

    def link(self, row: dict, trial: bool = False) -> str:
        until = int(time()) + LINK_SECONDS
        return f"{DOWNLOAD}{row['id']}?until={until}&trial={int(trial)}&key={self._signature(row['id'], until, trial)}"

    def admitted(self, identity: str, until: int, trial: bool, key: str) -> dict | None:
        row = self.base and (self.find(self.state(), identity) if trial else self.offered())
        if not row or row["id"] != identity or until <= time():
            return None
        return row if hmac.compare_digest(self._signature(identity, until, trial).encode(), key.encode()) else None


class DesktopWork:
    """One job at a time: let the updater bring the newest program if there is a newer one, then pack."""

    def __init__(self, updater: Updater, packages: DesktopPackages, environment: str):
        self.updater, self.packages, self.environment = updater, packages, environment
        self.job: dict | None = None
        self.task: asyncio.Task | None = None

    @property
    def program(self) -> Path | None:
        return self.updater.base / "desktop" if self.updater.base else None

    def loaded(self) -> dict | None:
        try:
            return json.loads((self.program / "latest.json").read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            return None

    @staticmethod
    def _newer(available: dict | None, loaded: dict | None) -> bool:
        return bool(available) and (not loaded or available["release"] != loaded["release"])

    def due(self) -> dict | None:
        """The newer program that the download page should get by itself: only after the owner published one by hand,
        and only when the website already runs that version."""
        state, status = self.packages.state(), self.updater.read()
        published = state["published"] or {}
        if not state["automatic"] or not published.get("userId") or published.get("held") or status["state"] != "READY":
            return None
        offered = self.packages.find(state, published["package"])
        available = (status.get("desktop") or {}).get("available") or self.loaded()
        if not offered or not self._newer(available, offered) or _number(available) < _number(offered):
            return None
        return available if _number(status.get("current")) >= _number(available) else None

    def start(self, person, options: Options | None = None) -> None:
        if self.task and not self.task.done():
            raise HTTPException(409, "DESKTOP_JOB_RUNNING")
        if self.environment not in ("staging", "production") or self.packages.base is None:
            raise HTTPException(503, "DESKTOP_NOT_AVAILABLE_HERE")
        state = self.packages.state()
        options = options or Options(**state["options"])
        if options.simulator and not self.packages.sample():
            raise HTTPException(409, "DESKTOP_SAMPLE_MISSING")
        status, request = self.updater.read(), None
        available = (status.get("desktop") or {}).get("available")
        if self._newer(available, self.loaded()):
            request = self.updater.ask(person, "desktop", available["release"])["requestId"]
        elif not self.loaded():
            raise HTTPException(409, "DESKTOP_PROGRAM_MISSING")
        self.packages.save({**state, "options": options.model_dump()})  # Renewals keep them.
        self.job = {"state": "RUNNING", "step": "DOWNLOAD" if request else "PACK", "version": None, "percent": None, "received": None, "message": None}
        self.task = asyncio.create_task(self._run(request, person.name, options))

    async def _run(self, request: str | None, by: str, options: Options) -> None:
        code = None
        try:
            if request:
                await self._arrival(request)
            if (options.simulator or options.data != "NONE") and _number(self.loaded()) < WITH_DATA:
                raise Problem("DESKTOP_PROGRAM_TOO_OLD")
            data = {f"energy-sample/{name}": path for name, path in self.packages.sample().items()} if options.simulator else {}
            if options.data != "NONE":
                self.job.update(step="DATA", percent=None, received=None)
                data |= await self._data(options)
            self.job.update(step="PACK", percent=None, received=None)
            await asyncio.to_thread(self._pack, by, options, data)
        except Problem as problem:
            code = str(problem)
        except (OSError, ValueError, KeyError):
            code = "DESKTOP_PACK_FAILED"
        self.job = {**self.job, "state": "FAILED" if code else "DONE", "step": None, "percent": None, "received": None, "message": code}

    async def _data(self, options: Options) -> dict[str, Path]:
        """The published base data of this site and what its pages show, written by a process of its own (desktop_data.py)."""
        folder = self.packages.base / "data"
        process = await asyncio.create_subprocess_exec("nice", "-n", "10", sys.executable, "-m", "yhcpower_platform.desktop_data",
                                                       str(folder), options.data, *options.countries, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        errors = asyncio.create_task(process.stderr.read())
        try:
            async for line in process.stdout:
                done, total = map(int, line.split())
                self.job.update(percent=done * 100 // total)
            if await process.wait():
                logging.getLogger(__name__).warning("desktop data failed: %s", (await errors).decode(errors="replace")[-2000:])
                raise Problem("DESKTOP_DATA_FAILED")
        finally:
            if process.returncode is None:
                process.kill()
        return {name: Path(path) for name, path in json.loads((folder / "files.json").read_text(encoding="utf-8")).items()}

    async def _arrival(self, request: str) -> None:
        until = time() + WAIT_SECONDS
        while time() < until:
            status = self.updater.read()
            if status["state"] != "READY":
                raise Problem("UPDATER_NOT_RUNNING")
            job = (status.get("desktop") or {}).get("job") or {}
            if job.get("id") == request:
                if job["state"] == "DONE":
                    return
                if job["state"] == "FAILED":
                    raise Problem(job.get("message") or "DESKTOP_PACK_FAILED")
                self.job.update(version=job.get("version"), percent=job.get("percent"), received=job.get("received"))
            await asyncio.sleep(FOLLOW_SECONDS)
        raise Problem("DESKTOP_PACK_FAILED")

    def _pack(self, by: str, options: Options, data: dict[str, Path]) -> None:
        program, loaded = self.program, self.loaded()
        for left in (*self.packages.base.glob("*.inner"), *self.packages.base.glob("*.new")):  # from a run that was cut off
            left.unlink(missing_ok=True)
        size = sum(file.stat().st_size for file in program.rglob("*") if file.is_file())
        if shutil.disk_usage(self.packages.base).free < 3 * size + 2 * sum(path.stat().st_size for path in data.values()):
            raise Problem("DESKTOP_DISK_FULL")
        site, identity = site_files(self.environment, program), uuid4().hex
        new = self.packages.base / f"{identity}.new"
        try:
            size, sha = pack(program, site, new, data)
            self.packages.keep_list(identity, update_files(new, loaded["version"]))
            os.replace(new, self.packages.base / f"{identity}.zip")
        finally:
            new.unlink(missing_ok=True)
            shutil.rmtree(self.packages.base / "data", ignore_errors=True)
        name = BRAND.name or SHIPPED
        safe = re.sub(r"[/:*?|]", "", name).strip(". ") or "软件"
        state = self.packages.state()
        self.packages.save({**state, "packages": [{
            "id": identity, "version": loaded["version"], "release": loaded["release"], "name": name, "origin": site_identity.ORIGIN, "mark": _mark(site),
            "fileName": f"{safe}-桌面版-{loaded['version']}.zip", "sizeBytes": size, "sha256": sha, "createdAt": moment(), "by": by,
            **options.model_dump()}, *state["packages"]]})

    def view(self) -> dict:
        status, state, loaded = self.updater.read(), self.packages.state(), self.loaded()
        desktop, published = status.get("desktop") or {}, state["published"] or {}
        available = desktop.get("available") or loaded
        package = next(iter(state["packages"]), None)
        package = self.packages.find(state, package and package["id"])
        reason = None
        if package and available and available["release"] != package["release"]:
            reason = "VERSION"
        elif package and loaded and package["mark"] != _mark(site_files(self.environment, self.program)):
            reason = "BRAND"
        fields = ("id", "version", "name", "origin", "fileName", "sizeBytes", "sha256", "createdAt", "by")
        show = lambda row: row and {**{key: row[key] for key in fields}, **{key: row.get(key, value) for key, value in Options().model_dump().items()}}
        return {"updater": status["state"], "checking": bool(status.get("waiting") or status.get("checking")), "checkedAt": status.get("checkedAt"),
                "site": {"name": BRAND.name or SHIPPED, "origin": site_identity.ORIGIN, "current": status.get("current"), "available": status.get("available")},
                "desktop": {
                    "available": available and {key: available.get(key) for key in ("version", "builtAt", "sizeBytes")}, "outdated": reason,
                    "package": show(package), "published": show(self.packages.find(state, published.get("package"))),
                    "previous": show(self.packages.find(state, published.get("previous"))), "job": self.job,
                    "options": state["options"], "sampleReady": self.packages.sample() is not None,
                    "automatic": "OFF" if not state["automatic"] else "ON" if published.get("userId") and not published.get("held") else "WAITING"}}


def create_client_programs_router(updater_folder: str | None, desktop_folder: str | None, environment: str, downloads,
                                  background: bool = False, mini_folder: str | None = None, holdings=None) -> APIRouter:
    router, updater, packages = APIRouter(prefix=PREFIX), Updater(updater_folder), DesktopPackages(desktop_folder)
    work = DesktopWork(updater, packages, environment)
    mini = MiniProgram(mini_folder, environment)

    held: list = [0.0, [], []]

    async def countries(fresh: bool = False) -> list[dict]:
        """What this site has; the page asks every few seconds while it is open."""
        if holdings and (fresh or held[0] < monotonic()):
            held[:] = monotonic() + HOLDINGS_SECONDS, await holdings(), await asyncio.to_thread(shares)
        return held[1]

    async def whole() -> dict:
        value = await asyncio.to_thread(lambda: {**work.view(), "mini": mini.view()})
        value["desktop"] |= {"countries": await countries(), "languages": LANGUAGES, "contents": held[2], "advanced": ADVANCED}
        return value

    async def offer(user_id: str, state: dict, release: dict) -> None:
        """The download page shows version, size and checksum of what it hands out; the desktop announces the version."""
        settings = await downloads.get()
        revision = settings.pop("revision")
        await downloads.save({**settings, **release}, revision, user_id)
        packages.save(state)

    async def put_out(state: dict, identity: str, user_id: str) -> None:
        row, before = packages.find(state, identity), state["published"] or {}
        settings = await downloads.get()
        row["before"] = {key: settings[key] for key in RELEASE}
        published = {"package": identity, "previous": before.get("package"), "userId": user_id}
        await offer(user_id, {**state, "published": published}, {key: row[key] for key in RELEASE})

    async def renew() -> bool:
        """Make and publish the installer of a newer program without anybody at the page."""
        if (work.task and not work.task.done()) or not work.due():
            return False
        user_id = packages.state()["published"]["userId"]
        before = packages.state()["packages"][0]["id"]
        work.start(Person(user_id, "自动更新"))
        await work.task
        state = packages.state()
        # Somebody may have changed the page meanwhile; their choice counts.
        if work.job["state"] == "DONE" and state["packages"][0]["id"] != before and work.due():
            await put_out(state, state["packages"][0]["id"], user_id)
            return True
        return False

    async def keep_new() -> None:
        while True:
            pause = AUTOMATIC_SECONDS
            try:
                if work.due():
                    pause = AUTOMATIC_SECONDS if await renew() else RETRY_SECONDS
            except asyncio.CancelledError:
                raise
            except HTTPException:  # The updater is busy with something else.
                pass
            except Exception:
                logging.getLogger(__name__).exception("The desktop installer could not be renewed")
                pause = RETRY_SECONDS
            await asyncio.sleep(pause)

    if background and packages.base is not None and updater.base is not None:
        keeper: list[asyncio.Task] = []

        @router.on_event("startup")
        async def begin():
            keeper.append(asyncio.create_task(keep_new()))

        @router.on_event("shutdown")
        async def end():
            keeper.pop().cancel()

    async def change(action):
        try:
            await action
        except SystemSettingsError as error:
            raise HTTPException(error.status, error.code) from None
        return await whole()

    @router.get("")
    async def view(request: Request, response: Response):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"
        return await whole()

    @router.post("/check")
    async def check(request: Request):
        updater.ask(person_of(request), "check")
        return await whole()

    @router.post("/desktop/generate")
    async def generate(request: Request, options: Options | None = None):
        person = person_of(request)
        if options and options.data != "NONE":
            ready = {row["code"] for row in await countries(True) if row["supported"] and row["province" if options.data == "PROVINCE" else "all"]}
            if not options.countries or set(options.countries) - ready:
                raise HTTPException(409, "DESKTOP_DATA_MISSING")
            options.countries = [row["code"] for row in held[1] if row["code"] in options.countries]
        elif options:
            options.countries = []
        work.start(person, options)
        return await whole()

    @router.put("/desktop/sample/{name}")
    async def add_sample(request: Request, name: Literal[tuple(SAMPLE)]):
        person_of(request)
        if packages.base is None:
            raise HTTPException(503, "DESKTOP_NOT_AVAILABLE_HERE")
        content = b""
        async for chunk in request.stream():
            content += chunk
            if len(content) > SAMPLE_BYTES:
                raise HTTPException(422, "DESKTOP_SAMPLE_INVALID")
        packages.add_sample(name, content)
        return await whole()

    @router.post("/desktop/packages/{identity}/link")
    def link(request: Request, identity: str):
        person_of(request)
        row = packages.base and packages.find(packages.state(), identity)
        if not row:
            raise HTTPException(404, "DESKTOP_PACKAGE_NOT_FOUND")
        return {"url": site_identity.ORIGIN + packages.link(row, trial=True)}

    @router.post("/desktop/packages/{identity}/publish")
    async def publish(request: Request, identity: str):
        person, state = person_of(request), packages.state()
        if not (packages.base and packages.find(state, identity)):
            raise HTTPException(404, "DESKTOP_PACKAGE_NOT_FOUND")
        if (state["published"] or {}).get("package") == identity:
            return await whole()
        return await change(put_out(state, identity, person.user_id))

    @router.post("/desktop/automatic/{choice}")
    async def automatic(request: Request, choice: Literal["on", "off"]):
        person_of(request)
        if packages.base is None:
            raise HTTPException(503, "DESKTOP_NOT_AVAILABLE_HERE")
        packages.save({**packages.state(), "automatic": choice == "on"})
        return await whole()

    @router.post("/desktop/withdraw")
    async def withdraw(request: Request):
        """Back to the package before, or to the download page as it was before the first one."""
        person, state = person_of(request), packages.state()
        now = state["published"]
        if not now:
            raise HTTPException(409, "DESKTOP_NOTHING_PUBLISHED")
        row, back = packages.find(state, now["package"]), packages.find(state, now.get("previous"))
        # Held: the version that was taken back must not return by itself; the next publication by hand ends this.
        published = {"package": back["id"], "previous": None, "userId": person.user_id, "held": True} if back else None
        return await change(offer(person.user_id, {**state, "published": published}, (row or {}).get("before") or {"version": "", "sizeBytes": 0, "sha256": ""}))

    @router.get("/mini/project")
    def mini_project(request: Request):
        person_of(request)
        return Response(mini.package(), media_type="application/zip", headers={"Cache-Control": "no-store"})

    @router.post("/mini/upload")
    async def mini_upload(request: Request):
        mini.start(person_of(request))
        return await whole()

    return router


def create_client_download_router(packages: DesktopPackages) -> APIRouter:
    router = APIRouter()

    @router.get(DOWNLOAD + "{identity}", include_in_schema=False)
    def download(identity: str, until: int, key: str, trial: bool = False):
        row = packages.admitted(identity, until, trial, key)
        if not row:
            raise HTTPException(404, "DOWNLOAD_LINK_EXPIRED")
        return packages.answer(row)

    @router.get(UPDATE, include_in_schema=False)
    def update(response: Response):
        """The version on the download page and its files. Nothing here is secret: the program is public, and the
        package without its data is all that can be reached."""
        response.headers["Cache-Control"] = "no-store"
        found = packages.update()
        if not found:
            return {"version": None, "files": []}
        return {**found[1], "files": [{key: value for key, value in row.items() if key != "start"} for row in found[1]["files"]]}

    @router.get(UPDATE + "/{sha256}", include_in_schema=False)
    def update_file(request: Request, sha256: str):
        package, listed = packages.update() or (None, {"files": []})
        row = next((row for row in listed["files"] if row["sha256"] == sha256), None)
        if not row:
            raise HTTPException(404, "DESKTOP_UPDATE_CHANGED")
        total, wanted = row["packedBytes"], re.fullmatch(r"bytes=(\d{1,12})-", request.headers.get("range", ""))
        first = int(wanted[1]) if wanted and int(wanted[1]) < total else 0

        def content():
            with open(package, "rb") as file:
                file.seek(row["start"] + first)
                left = total - first
                while left and (block := file.read(min(left, 1 << 18))):
                    left -= len(block)
                    yield block
        headers = {"Content-Length": str(total - first), "Cache-Control": "no-store", "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff"}
        if first:
            headers["Content-Range"] = f"bytes {first}-{total - 1}/{total}"
        return StreamingResponse(content(), 206 if first else 200, headers, "application/octet-stream")

    return router
