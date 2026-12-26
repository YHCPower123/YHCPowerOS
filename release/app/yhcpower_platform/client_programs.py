"""The admin page "多端管理": the desktop installer of this site.

The updater on the host brings one signed program that serves every site and carries no base data. This module adds
the address, name and logo of this site and packs the installer: no compiling here. A finished package waits for the
owner, who publishes it to the site's own download page.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import hashlib
import hmac
from io import BytesIO
import json
import os
from pathlib import Path
import re
import secrets
import shutil
from time import time
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse
from PIL import Image

from . import site_identity
from .admin_staff.routes import person_of
from .desktop_package import Problem, pack
from .site_brand import BRAND, SHIPPED
from .system_settings.models import SystemSettingsError
from .system_update import Updater

PREFIX = "/api/v2/admin/clients"
DOWNLOAD = "/api/v2/desktop-installer/"  # every gateway hands /api/ to the site; other addresses each need a rule there
LINK_SECONDS = 2 * 60 * 60
RELEASE = ("version", "sizeBytes", "sha256")  # the part of the download settings that describes the installer
FOLLOW_SECONDS, WAIT_SECONDS = 2, 60 * 60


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


def _mark(files: dict[str, bytes]) -> str:
    return hashlib.sha256(b"\0".join(files.values())).hexdigest()


class DesktopPackages:
    """The packages of this site and which of them the download page offers. Every process reads the same file."""

    def __init__(self, folder: str | os.PathLike | None):
        self.base = Path(folder) if folder else None

    def state(self) -> dict:
        try:
            value = json.loads((self.base / "state.json").read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            value = {}
        return {"packages": value.get("packages", []), "published": value.get("published")}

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

    def start(self, person) -> None:
        if self.task and not self.task.done():
            raise HTTPException(409, "DESKTOP_JOB_RUNNING")
        if self.environment not in ("staging", "production") or self.packages.base is None:
            raise HTTPException(503, "DESKTOP_NOT_AVAILABLE_HERE")
        status, request = self.updater.read(), None
        available = (status.get("desktop") or {}).get("available")
        if self._newer(available, self.loaded()):
            request = self.updater.ask(person, "desktop", available["release"])["requestId"]
        elif not self.loaded():
            raise HTTPException(409, "DESKTOP_PROGRAM_MISSING")
        self.job = {"state": "RUNNING", "step": "DOWNLOAD" if request else "PACK", "percent": None, "received": None, "message": None}
        self.task = asyncio.create_task(self._run(request, person.name))

    async def _run(self, request: str | None, by: str) -> None:
        code = None
        try:
            if request:
                await self._arrival(request)
            self.job.update(step="PACK", percent=None, received=None)
            await asyncio.to_thread(self._pack, by)
        except Problem as problem:
            code = str(problem)
        except (OSError, ValueError, KeyError):
            code = "DESKTOP_PACK_FAILED"
        self.job = {**self.job, "state": "FAILED" if code else "DONE", "step": None, "percent": None, "received": None, "message": code}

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
                self.job.update(percent=job.get("percent"), received=job.get("received"))
            await asyncio.sleep(FOLLOW_SECONDS)
        raise Problem("DESKTOP_PACK_FAILED")

    def _pack(self, by: str) -> None:
        program, loaded = self.program, self.loaded()
        for left in (*self.packages.base.glob("*.inner"), *self.packages.base.glob("*.new")):  # from a run that was cut off
            left.unlink(missing_ok=True)
        size = sum(file.stat().st_size for file in program.rglob("*") if file.is_file())
        if shutil.disk_usage(self.packages.base).free < 3 * size:
            raise Problem("DESKTOP_DISK_FULL")
        site, identity = site_files(self.environment, program), uuid4().hex
        new = self.packages.base / f"{identity}.new"
        try:
            size, sha = pack(program, site, new)
            os.replace(new, self.packages.base / f"{identity}.zip")
        finally:
            new.unlink(missing_ok=True)
        name = BRAND.name or SHIPPED
        safe = re.sub(r"[/:*?|]", "", name).strip(". ") or "软件"
        state = self.packages.state()
        self.packages.save({**state, "packages": [{
            "id": identity, "version": loaded["version"], "release": loaded["release"], "name": name, "origin": site_identity.ORIGIN, "mark": _mark(site),
            "fileName": f"{safe}-桌面版-{loaded['version']}.zip", "sizeBytes": size, "sha256": sha, "createdAt": moment(), "by": by}, *state["packages"]]})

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
        show = lambda row: row and {key: row[key] for key in fields}
        return {"updater": status["state"], "checking": bool(status.get("waiting") or status.get("checking")), "checkedAt": status.get("checkedAt"),
                "site": {"name": BRAND.name or SHIPPED, "origin": site_identity.ORIGIN, "current": status.get("current"), "available": status.get("available")},
                "desktop": {
                    "available": available and {key: available.get(key) for key in ("version", "builtAt", "sizeBytes")}, "outdated": reason,
                    "package": show(package), "published": show(self.packages.find(state, published.get("package"))),
                    "previous": show(self.packages.find(state, published.get("previous"))), "job": self.job}}


def create_client_programs_router(updater_folder: str | None, desktop_folder: str | None, environment: str, downloads) -> APIRouter:
    router, updater, packages = APIRouter(prefix=PREFIX), Updater(updater_folder), DesktopPackages(desktop_folder)
    work = DesktopWork(updater, packages, environment)

    async def offer(person, state: dict, release: dict) -> None:
        """The download page shows version, size and checksum of what it hands out; the desktop announces the version."""
        settings = await downloads.get()
        revision = settings.pop("revision")
        await downloads.save({**settings, **release}, revision, person.user_id)
        packages.save(state)

    async def change(action):
        try:
            await action
        except SystemSettingsError as error:
            raise HTTPException(error.status, error.code) from None
        return work.view()

    @router.get("")
    def view(request: Request, response: Response):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"
        return work.view()

    @router.post("/check")
    def check(request: Request):
        updater.ask(person_of(request), "check")
        return work.view()

    @router.post("/desktop/generate")
    async def generate(request: Request):
        work.start(person_of(request))
        return work.view()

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
        row, before = packages.base and packages.find(state, identity), state["published"] or {}
        if not row:
            raise HTTPException(404, "DESKTOP_PACKAGE_NOT_FOUND")
        if before.get("package") == identity:
            return work.view()

        async def act():
            settings = await downloads.get()
            row["before"] = {key: settings[key] for key in RELEASE}
            await offer(person, {**state, "published": {"package": identity, "previous": before.get("package")}}, {key: row[key] for key in RELEASE})
        return await change(act())

    @router.post("/desktop/withdraw")
    async def withdraw(request: Request):
        """Back to the package before, or to the download page as it was before the first one."""
        person, state = person_of(request), packages.state()
        now = state["published"]
        if not now:
            raise HTTPException(409, "DESKTOP_NOTHING_PUBLISHED")
        row, back = packages.find(state, now["package"]), packages.find(state, now.get("previous"))
        published = {"package": back["id"], "previous": None} if back else None
        return await change(offer(person, {**state, "published": published}, (row or {}).get("before") or {"version": "", "sizeBytes": 0, "sha256": ""}))

    return router


def create_client_download_router(packages: DesktopPackages) -> APIRouter:
    router = APIRouter()

    @router.get(DOWNLOAD + "{identity}", include_in_schema=False)
    def download(identity: str, until: int, key: str, trial: bool = False):
        row = packages.admitted(identity, until, trial, key)
        if not row:
            raise HTTPException(404, "DOWNLOAD_LINK_EXPIRED")
        return packages.answer(row)

    return router
