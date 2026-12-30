"""The admin page "多端生成管理": the desktop installer of this site, and the addresses for its mini program.

The updater on the host brings one signed program that serves every site and carries no base data. This module adds
the address, name and logo of this site, on request also its base data and the example curves of the simulator, and
packs the installer: no compiling here. A finished package waits for the owner, who publishes it to the site's own
download page. The same package updates the programs that are already installed. The owner says how many packages stay on
the server. Visitors take the small installer, which fetches that package from this site, or the whole package from the net
disks; the site's own copy, in its bucket (object_storage.py) or on the server, is the spare way. Both of the site's own
ways have daily limits (download_limits.py).
"""
from __future__ import annotations

import asyncio
from base64 import b64encode
from datetime import datetime, timezone
from functools import cache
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
from fastapi.responses import FileResponse, RedirectResponse, StreamingResponse
from PIL import Image
from pydantic import BaseModel, ConfigDict, Field

from . import desktop_signing, site_identity
from .admin_staff.policy import Person
from .admin_staff.routes import person_of
from .desktop_content import shares
from .desktop_package import Problem, components, pack, patches, starter, update_files
from .download_limits import DownloadLimits, Limits
from .mini_program import MiniProgram
from .object_storage import ObjectStorage, StorageError
from .request_guard import request_address
from .site_brand import BRAND, SHIPPED
from .system_settings.downloads import CHANNELS, behind
from .system_settings.models import SystemSettingsError
from .system_update import Updater

PREFIX = "/api/v2/admin/clients"
DOWNLOAD = "/api/v2/desktop-installer/"  # every gateway hands /api/ to the site; other addresses each need a rule there
UPDATE = "/api/v2/desktop-update"
STARTER, WHOLE = "/api/v2/desktop-setup", "/api/v2/desktop-package"  # SiteStarter.cs asks for the second
WITH_DATA = (0, 1, 99)  # Older programs refuse a package with data,
WITH_BRANDS = (0, 2, 23)  # and older ones example projects and the key for OEM brands.
# The curves behind the example sites on the energy page. They are not part of the public program: the owner adds
# them once. The desktop checks the same values (build.rs).
SAMPLE = {"public-4.dat.gz": "e0e57aa21f3995dd080c139d83202f78afc64cdfd99557e53c707760db28b3aa",
          "reference.gz": "0cec958d370e34a4d322da4017a9b25f1170bf405488db6aceb610f6f3370c6a"}
# The curves of the example stations came later: a site without them packs the first two examples only.
STATIONS = {"sites.gz": "b7da9fcaa0c6fe1fd1e080983fc083c7317fafb46fd618bdff2c942c0377c190"}
# The four example projects, added once like the curves. The desktop checks the same value (bundled_projects.rs).
EXAMPLES = {"projects.sqlite3": "ef4aa2d17767afee7e6aff2cab52a1de01b4015322066068f1e43faa58e5745f"}
LANGUAGES = ({"code": "zh-CN", "name": "中文", "ready": True}, {"code": "en", "name": "英文", "ready": False},
             {"code": "vi", "name": "越南语", "ready": False})  # Only the ones that the desktop program speaks are ready.
HOLDINGS_SECONDS = 60
SAMPLE_BYTES, EXAMPLE_BYTES = 1 << 20, 1 << 25
KEEP, RESERVE = 5, 1 << 30  # packages on the disk; bytes that generating never touches
FOLDER = "yhcpoweros/desktop"
STORED, STORED_FILE = FOLDER + "/{}.zip", FOLDER + "/parts/{}"  # up to 0.2.46 "files/": some copies there are empty
READER = "bill-reader.zip"  # what recognises electricity bills; the desktop fetches it when it is first used
UNUSED_SECONDS = 24 * 60 * 60
COPIED = 64 * 1024  # smaller files are not worth a copy in the bucket
# Belongs to "全部" only. Neither exists yet. What only members may open is never packed.
ADVANCED = ({"code": "KNOWLEDGE", "name": "高级知识库", "ready": False}, {"code": "SCENES", "name": "高级 3D 场景", "ready": False})
TRIAL_SECONDS, LINK_SECONDS = 2 * 60 * 60, 2 * 60  # A visitor's download begins at once.
RELEASE = ("version", "sizeBytes", "sha256")  # the part of the download settings that describes the installer
FOLLOW_SECONDS, WAIT_SECONDS = 2, 60 * 60
AUTOMATIC_SECONDS, RETRY_SECONDS = 5 * 60, 6 * 60 * 60
DOWNLOAD_PAUSES = 3 * 60, 10 * 60, 30 * 60, 60 * 60  # a download goes on where it broke off, so it is tried again soon
BY_HAND = 6  # as often is a job of the page tried, in all about three hours


def moment(at: float | None = None) -> str:
    return datetime.fromtimestamp(time() if at is None else at, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _logo(program: Path) -> bytes:
    """The site's logo, or the shipped icon."""
    if BRAND.logo:
        return BRAND.logo
    output = BytesIO()
    with Image.open(program / "icon.ico") as icon:
        icon.convert("RGBA").save(output, "PNG")
    return output.getvalue()


@cache
def _brand_key(file: str) -> str:
    """The public half of the key that signs OEM brands (site.sh oem-key)."""
    from cryptography.hazmat.primitives import serialization as s
    key = s.load_pem_private_key(Path(file).read_bytes(), None).public_key()
    return b64encode(key.public_bytes(s.Encoding.DER, s.PublicFormat.PKCS1)).decode()


def site_files(environment: str, program: Path, version: tuple[int, ...]) -> dict[str, bytes]:
    """What makes the general program the program of this site; the desktop reads both files at its start."""
    site = {"schemaVersion": 1, "origin": site_identity.ORIGIN, "environment": environment, "name": BRAND.name or SHIPPED}
    file = os.environ.get("YHCPOWER_OEM_SIGNING_KEY_FILE")
    if file and version >= WITH_BRANDS:
        try:
            site["brandKey"] = _brand_key(file)
        except (OSError, ValueError, TypeError):
            logging.getLogger(__name__).error("The key for OEM brands is unreadable")
    return {".oem/site.json": json.dumps(site, ensure_ascii=False).encode(), ".oem/logo.png": _logo(program)}


def _number(version: dict | None) -> tuple[int, ...]:
    return tuple(map(int, re.findall(r"\d+", (version or {}).get("version") or "")))


def _mark(files: dict[str, bytes]) -> str:
    return hashlib.sha256(b"\0".join(files.values())).hexdigest()


def _safe(name: str) -> str:
    return re.sub(r"[/:*?|]", "", name).strip(". ") or "软件"


class Options(BaseModel):
    """What the installer carries."""
    model_config = ConfigDict(extra="forbid")
    data: Literal["NONE", "PROVINCE", "ALL"] = "NONE"  # PROVINCE: the hours of a district come when it is used
    countries: list[str] = Field([], max_length=20)
    language: Literal["zh-CN"] = "zh-CN"
    simulator: bool = False
    projects: bool = False  # the example projects; they show Chinese places
    reader: bool = False  # the recognition of electricity bills comes along instead of when it is first used


class Keep(BaseModel):
    model_config = ConfigDict(extra="forbid")
    count: int = Field(strict=True, ge=2, le=100)


class DesktopPackages:
    """The packages of this site and which of them the download page offers. Every process reads the same file."""
    STARTER = STARTER

    def __init__(self, folder: str | os.PathLike | None):
        self.base = Path(folder) if folder else None

    def state(self) -> dict:
        try:
            value = json.loads((self.base / "state.json").read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            value = {}
        return {"packages": value.get("packages", []), "published": value.get("published"), "automatic": value.get("automatic", True),
                "keep": value.get("keep", KEEP), "original": value.get("original"),
                "options": Options(**value.get("options", {})).model_dump()}

    def save(self, state: dict) -> None:
        """The oldest packages go when there are more than the owner wants; never the newest and the published one."""
        published = (state["published"] or {}).get("package")
        kept, old = list(state["packages"]), [row for row in state["packages"][1:] if row["id"] != published]
        while len(kept) > state["keep"] and old:
            kept.remove(old.pop())
        state = {**state, "packages": kept}
        temporary = self.base / "state.json.new"
        temporary.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
        os.replace(temporary, self.base / "state.json")
        names = {row["id"] + ".zip" for row in kept}
        for file in self.base.glob("*.zip"):
            if file.name not in names:
                file.unlink(missing_ok=True)
                self._list(file.stem).unlink(missing_ok=True)
        used = {sha for file in self.base.glob("*.files.json") for sha in self._parts(file)}
        for file in self.parts.glob("*"):
            # A package that is being made is not listed yet.
            if file.name not in used and file.stat().st_mtime < time() - UNUSED_SECONDS:
                file.unlink(missing_ok=True)

    @property
    def parts(self) -> Path:
        """Files beside the packages, by their checksum: differences to earlier versions, and components."""
        return self.base / "parts"

    @staticmethod
    def _parts(file: Path) -> list[str]:
        try:
            value = json.loads(file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []
        return [*(row["sha256"] for row in value.get("patches", ())), *value.get("components", {}).values()]

    def starter(self) -> dict | None:
        """The small installer, which fetches the published package from this site."""
        try:
            return json.loads((self.base / "starter/about.json").read_text(encoding="utf-8")) if self.base else None
        except (OSError, ValueError):
            return None

    def started(self) -> dict | None:
        """The same, when there is a published package for it."""
        return self.starter() if self.offered() else None

    def listed(self, identity: str) -> dict | None:
        try:
            return json.loads(self._list(identity).read_text(encoding="utf-8"))
        except FileNotFoundError:  # made by an earlier version
            return None

    def fetched(self, sha256: str) -> tuple[Path, int, int] | None:
        """A file for installed programs: where it lies, from which byte and how long. Also those of the package before:
        a program that began then may finish. Components come from every kept package, because older programs ask for theirs."""
        for package, listed in filter(None, (self.update(), self.update(former=True))):
            for row in listed["files"]:
                if row["sha256"] == sha256:
                    return package, row["start"], row["packedBytes"]
        state = self.state() if self.base else {"packages": []}
        for row in state["packages"]:
            if sha256 in self._parts(self._list(row["id"])) and (self.parts / sha256).is_file():
                return self.parts / sha256, 0, (self.parts / sha256).stat().st_size
        return None

    def whole(self, sha256: str) -> dict | None:
        """The published package itself, or the one before: a small installer that began then may finish."""
        state = self.state() if self.base else {"packages": [], "published": None}
        rows = (self.find(state, (state["published"] or {}).get(key)) for key in ("package", "previous"))
        return next((row for row in rows if row and row["sha256"] == sha256), None)

    def copied(self, identity: str) -> list[str]:
        """What the bucket holds beside the package itself, so that installed programs need not ask the server."""
        listed = self.listed(identity) or {"files": []}
        return list(dict.fromkeys([*(row["sha256"] for row in listed["files"] if row["packedBytes"] >= COPIED), *self._parts(self._list(identity))]))

    def _list(self, identity: str) -> Path:
        return self.base / f"{identity}.files.json"

    def keep_list(self, identity: str, value: dict) -> None:
        self._list(identity).write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")

    def update(self, former: bool = False) -> tuple[Path, dict] | None:
        """The package on the download page and its files, for the programs that are already installed.

        `former`: the package that it replaced; a program that began before may finish."""
        state = self.state() if self.base else {"packages": [], "published": None}
        row = self.find(state, (state["published"] or {}).get("previous" if former else "package"))
        listed = row and self.listed(row["id"])
        return (self.path(row), listed) if listed else None

    # The installers this site made: an OEM package may only carry one of them.
    def _installers(self) -> list[str]:
        try:
            return json.loads((self.base / "installers.json").read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            return []

    def issue(self, installer: Path) -> None:
        known, sha = self._installers(), hashlib.sha256(installer.read_bytes()).hexdigest()
        if sha not in known:
            temporary = self.base / "installers.json.new"
            temporary.write_text(json.dumps([*known, sha]), encoding="utf-8")
            os.replace(temporary, self.base / "installers.json")

    def issued(self, sha256: str) -> bool:
        return sha256 in self._installers()

    # Which packages lie in the bucket, by its place. Only CloudCopies writes this file.
    def remote(self) -> dict[str, str]:
        try:
            return json.loads((self.base / "remote.json").read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            return {}

    def keep_remote(self, value: dict[str, str]) -> None:
        temporary = self.base / "remote.json.new"
        temporary.write_text(json.dumps(value), encoding="utf-8")
        os.replace(temporary, self.base / "remote.json")

    def examples(self) -> Path | None:
        file = self.base / "sample" / next(iter(EXAMPLES)) if self.base else None
        return file if file and file.is_file() else None

    def space(self, state: dict) -> dict:
        """What the kept packages need when their number is reached, and what the disk still has."""
        sizes = [self.path(row).stat().st_size for row in state["packages"] if self.path(row).is_file()] if self.base else []
        return {"used": sum(sizes), "each": max(sizes, default=0), "free": shutil.disk_usage(self.base).free if self.base else 0}

    def sample(self) -> dict[str, Path] | None:
        files = {name: self.base / "sample" / name for name in SAMPLE} if self.base else {}
        if not files or not all(path.is_file() for path in files.values()):
            return None
        return {**files, **{name: self.base / "sample" / name for name in STATIONS if self.stations()}}

    def stations(self) -> bool:
        return bool(self.base) and all((self.base / "sample" / name).is_file() for name in STATIONS)

    def add_sample(self, name: str, content: bytes) -> None:
        if hashlib.sha256(content).hexdigest() != {**SAMPLE, **STATIONS, **EXAMPLES}[name]:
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
        storage = None if trial else ObjectStorage.downloads()
        if storage and self.remote().get(row["id"]) == storage.place:
            return storage.link(STORED.format(row["id"]), row["fileName"], LINK_SECONDS)
        until = int(time()) + (TRIAL_SECONDS if trial else LINK_SECONDS)
        return f"{DOWNLOAD}{row['id']}?until={until}&trial={int(trial)}&key={self._signature(row['id'], until, trial)}"

    def admitted(self, identity: str, until: int, trial: bool, key: str) -> dict | None:
        row = self.base and (self.find(self.state(), identity) if trial else self.offered())
        if not row or row["id"] != identity or until <= time():
            return None
        return row if hmac.compare_digest(self._signature(identity, until, trial).encode(), key.encode()) else None


class CloudCopies:
    """Keeps the bucket like the disk: the published package is there, and what left the disk leaves the bucket."""

    def __init__(self, packages: DesktopPackages):
        self.packages, self.wake = packages, asyncio.Event()
        self.now: dict = {}  # package, percent, message

    def view(self, state: dict) -> dict:
        storage, published = ObjectStorage.downloads(), (state["published"] or {}).get("package")
        if not storage:
            return {"state": "NONE", "percent": None, "message": None}
        if not published or self.packages.remote().get(published) == storage.place:
            return {"state": "READY", "percent": None, "message": None}
        now = self.now if self.now.get("package") == published else {}
        return {"state": "FAILED" if now.get("message") else "RUNNING", "percent": now.get("percent"), "message": now.get("message")}

    async def sync(self) -> None:
        storage = ObjectStorage.downloads()
        if not storage:
            return
        remote, kept, row = self.packages.remote(), {row["id"] for row in self.packages.state()["packages"]}, self.packages.offered()
        if row and remote.get(row["id"]) != storage.place:
            self.now = {"package": row["id"], "percent": 0, "message": None}
            try:
                await storage.put(STORED.format(row["id"]), self.packages.path(row), lambda percent: self.now.update(percent=percent), row["fileName"])
            except StorageError as error:
                self.now.update(percent=None, message="STORAGE_" + str(error))
                return
            except FileNotFoundError:  # withdrawn and cleaned meanwhile
                return
            remote[row["id"]] = storage.place
            self.packages.keep_remote(remote)
        if row:
            await self._files(storage, remote, self.packages.copied(row["id"]))
        used = {"parts/" + sha for identity in kept for sha in self.packages.copied(identity)}
        for identity in [identity for identity in remote if identity not in kept | used]:
            try:
                if remote[identity] == storage.place:
                    await storage.remove(f"{FOLDER}/{identity}" if "/" in identity else STORED.format(identity))
            except StorageError:
                continue
            del remote[identity]
            self.packages.keep_remote(remote)

    async def _files(self, storage: ObjectStorage, remote: dict[str, str], names: list[str]) -> None:
        """The single files for installed programs. Until one is there the server hands it out."""
        for sha in names:
            found = self.packages.fetched(sha) if remote.get("parts/" + sha) != storage.place else None
            if not found:
                continue
            source, start, size = found
            try:
                await storage.put(STORED_FILE.format(sha), source, part=(start, size))
            except (StorageError, FileNotFoundError):  # Tried again after a while.
                return
            remote["parts/" + sha] = storage.place
            self.packages.keep_remote(remote)

    async def follow(self) -> None:
        while True:
            self.wake.clear()
            try:
                await self.sync()
            except Exception:
                logging.getLogger(__name__).exception("The installer could not be copied to the object storage")
            try:
                await asyncio.wait_for(self.wake.wait(), AUTOMATIC_SECONDS)
            except TimeoutError:
                pass


class DesktopWork:
    """One job at a time: let the updater bring the newest program if there is a newer one, then pack."""

    def __init__(self, updater: Updater, packages: DesktopPackages, environment: str):
        self.updater, self.packages, self.environment = updater, packages, environment
        self.job: dict | None = None
        self.task: asyncio.Task | None = None
        self.misses, self.pause_until = 0, 0.0
        self.request, self.moved = None, 0.0  # the download that the helper does for this job, and when it last moved
        self.again: tuple | None = None  # who asked for what, while a broken download will be tried again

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

    def admit(self, options: Options) -> None:
        """What the installer carries has to lie on this server."""
        if options.simulator and not self.packages.sample():
            raise HTTPException(409, "DESKTOP_SAMPLE_MISSING")
        if options.projects and not self.packages.examples():
            raise HTTPException(409, "DESKTOP_EXAMPLES_MISSING")

    def start(self, person, options: Options | None = None, by_hand: bool = False) -> None:
        if self.task and not self.task.done():
            raise HTTPException(409, "DESKTOP_JOB_RUNNING")
        if self.environment not in ("staging", "production") or self.packages.base is None:
            raise HTTPException(503, "DESKTOP_NOT_AVAILABLE_HERE")
        state = self.packages.state()
        options = options or Options(**state["options"])
        self.admit(options)
        status, request = self.updater.read(), None
        available = (status.get("desktop") or {}).get("available")
        if self._newer(available, self.loaded()):
            request = self.updater.ask(person, "desktop", available["release"])["requestId"]
        elif not self.loaded():
            raise HTTPException(409, "DESKTOP_PROGRAM_MISSING")
        self.packages.save({**state, "options": options.model_dump()})  # Renewals keep them.
        self.job = {"state": "RUNNING", "step": "DOWNLOAD" if request else "PACK", "version": None, "percent": None, "received": None, "message": None}
        if by_hand:
            self.misses = 0
        asked = (person, options) if by_hand or self.again else None
        self.again = None
        self.request, self.moved = request, time()
        self.task = asyncio.create_task(self._run(request, person.name, options, asked))

    def stop(self) -> None:
        """Only a download can be stopped; what follows takes a minute or two."""
        if self.request and self.job["state"] == "RUNNING" and self.job["step"] == "DOWNLOAD":
            self.updater.halt(self.request)
            self.request = None

    async def _run(self, request: str | None, by: str, options: Options, asked: tuple | None = None) -> None:
        code = None
        try:
            if request:
                await self._arrival(request)
            if (options.simulator or options.data != "NONE") and _number(self.loaded()) < WITH_DATA:
                raise Problem("DESKTOP_PROGRAM_TOO_OLD")
            if options.projects and _number(self.loaded()) < WITH_BRANDS:
                raise Problem("DESKTOP_PROGRAM_TOO_OLD")
            data = {f"energy-sample/{name}": path for name, path in self.packages.sample().items()} if options.simulator else {}
            if options.projects:
                data["projects/bundled-projects.sqlite3"] = self.packages.examples()
            if options.data != "NONE":
                self.job.update(step="DATA", percent=None, received=None)
                data |= await self._data(options)
            certificate, signed = desktop_signing.settings(), None
            if certificate:
                self.job.update(step="SIGN", percent=None, received=None)
                signed = await asyncio.to_thread(desktop_signing.sign, self.program, certificate, self.packages.base)
                await asyncio.to_thread(self._starter, certificate)
            else:
                await asyncio.to_thread(self._starter, None)
            self.job.update(step="PACK", percent=None, received=None)
            await asyncio.to_thread(self._pack, by, options, data, signed)
        except Problem as problem:
            code = str(problem)
        except (OSError, ValueError, KeyError):
            code = "DESKTOP_PACK_FAILED"
        # What is made by itself waits before the next attempt; a failed signature is not repeated quickly.
        broken = code and self.job["step"] == "DOWNLOAD" and code != "DESKTOP_STOPPED"
        self.misses = self.misses + 1 if broken else 0
        self.pause_until = time() + (DOWNLOAD_PAUSES[min(self.misses, len(DOWNLOAD_PAUSES)) - 1] if broken else RETRY_SECONDS) if code else 0
        self.again = asked if broken and self.misses < BY_HAND else None
        self.job = {**self.job, "state": "FAILED" if code else "DONE", "step": None, "percent": None, "received": None, "message": code}

    def _starter(self, certificate) -> None:
        """Made anew only when something in it changes, because Windows trusts a file more the longer it is known."""
        name, folder = BRAND.name or SHIPPED, self.packages.base / "starter"
        made = starter(self.program, {"origin": site_identity.ORIGIN, "name": name, "environment": self.environment})
        if not made:
            return
        mark, before = made[1] + (certificate["email"].lower() if certificate else ""), self.packages.starter()
        if before and before["mark"] == mark:
            return
        folder.mkdir(exist_ok=True)
        new = folder / "starter.new"
        try:
            new.write_bytes(made[0])
            signed = desktop_signing.sign_file(self.program, certificate, new) if certificate else None
            content = new.read_bytes()
            about = {"mark": mark, "fileName": f"{_safe(name)}-安装程序.exe", "sizeBytes": len(content), "sha256": hashlib.sha256(content).hexdigest(),
                     "signedBy": signed and signed["name"], "createdAt": moment()}
            os.replace(new, folder / "starter.exe")
            (folder / "about.new").write_text(json.dumps(about, ensure_ascii=False), encoding="utf-8")
            os.replace(folder / "about.new", folder / "about.json")
        finally:
            new.unlink(missing_ok=True)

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
        until, seen = time() + WAIT_SECONDS, None
        while time() < until:
            if self.request != request:
                raise Problem("DESKTOP_STOPPED")
            status = self.updater.read()
            if status["state"] != "READY":
                raise Problem("UPDATER_NOT_RUNNING")
            job = (status.get("desktop") or {}).get("job") or {}
            if job.get("id") == request:
                if job["state"] == "DONE":
                    return
                if job["state"] == "FAILED":
                    raise Problem(job.get("message") or "DESKTOP_PACK_FAILED")
                now = tuple(job.get(key) for key in ("version", "phase", "percent"))
                if now != seen:  # A slow line may take hours, as long as it moves.
                    self.moved, seen = time(), now
                    until = self.moved + WAIT_SECONDS
                self.job.update({key: job.get(key) for key in ("version", "phase", "line", "percent", "received")})
            await asyncio.sleep(FOLLOW_SECONDS)
        raise Problem("DESKTOP_PACK_FAILED")

    def _pack(self, by: str, options: Options, data: dict[str, Path], signed: tuple[Path, dict] | None) -> None:
        program, loaded = self.program, self.loaded()
        for left in (*self.packages.base.glob("*.inner"), *self.packages.base.glob("*.new")):  # from a run that was cut off
            left.unlink(missing_ok=True)
        size = sum(file.stat().st_size for file in program.rglob("*") if file.is_file())
        if shutil.disk_usage(self.packages.base).free < RESERVE + 3 * size + 2 * sum(path.stat().st_size for path in data.values()):
            raise Problem("DESKTOP_DISK_FULL")
        site, identity = site_files(self.environment, program, _number(loaded)), uuid4().hex
        parts = self.packages.parts
        new = self.packages.base / f"{identity}.new"
        try:
            fetched = components(program, parts)
            # An option for computers without a network. Up to 0.2.36 the program itself carried the reader.
            if options.reader and READER in fetched:
                data = {**data, f"components/{READER}": parts / fetched[READER]}
            size, sha = pack(program, site, new, data, signed and signed[0])
            listed = update_files(new, loaded["version"])
            self.packages.keep_list(identity, {**listed, "patches": patches(program, listed, signed and signed[0], parts), "components": fetched})
            self.packages.issue((signed[0] if signed else program) / "installer.exe")
            os.replace(new, self.packages.base / f"{identity}.zip")
        finally:
            new.unlink(missing_ok=True)
            shutil.rmtree(self.packages.base / "data", ignore_errors=True)
        name = BRAND.name or SHIPPED
        state = self.packages.state()
        self.packages.save({**state, "packages": [{
            "id": identity, "version": loaded["version"], "release": loaded["release"], "name": name, "origin": site_identity.ORIGIN, "mark": _mark(site),
            "fileName": f"{_safe(name)}-桌面版-{loaded['version']}.zip", "sizeBytes": size, "sha256": sha, "createdAt": moment(), "by": by,
            "signedBy": signed and signed[1]["name"], **options.model_dump()}, *state["packages"]]})

    def signing(self) -> dict:
        """`ready`: this site has a certificate. `publisher`: the one of the newest signature."""
        try:
            ready = bool(desktop_signing.settings())
        except Problem:
            ready = True
        return {"ready": ready, "publisher": desktop_signing.last(self.packages.base) if ready else None}

    def _shown_starter(self) -> dict | None:
        """`ready`: the download page offers it; not until a package that it can fetch is published."""
        value = self.packages.starter()
        return value and {**{key: value[key] for key in ("fileName", "sizeBytes", "signedBy", "createdAt")}, "address": STARTER, "ready": self.packages.started() is not None}

    def view(self) -> dict:
        job = self.job  # Before the packages: a job that has ended must not be shown without its package.
        if job and job["state"] == "FAILED" and (self.again or self.due()):
            job = {**job, "retryAt": moment(self.pause_until)}
        if job and job["state"] == "RUNNING" and job["step"] == "DOWNLOAD":
            job = {**job, "stillMinutes": int((time() - self.moved) // 60), "stoppable": bool(self.request)}
        status, state, loaded = self.updater.read(), self.packages.state(), self.loaded()
        desktop, published = status.get("desktop") or {}, state["published"] or {}
        available = desktop.get("available") or loaded
        package = next(iter(state["packages"]), None)
        package = self.packages.find(state, package and package["id"])
        signing, reason = self.signing(), None
        if package and available and available["release"] != package["release"]:
            reason = "VERSION"
        elif package and loaded and package["mark"] != _mark(site_files(self.environment, self.program, _number(loaded))):
            reason = "BRAND"
        elif package and signing["ready"] and not package.get("signedBy"):
            reason = "SIGNATURE"
        fields = ("id", "version", "name", "origin", "fileName", "sizeBytes", "sha256", "createdAt", "by")
        show = lambda row: row and {**{key: row[key] for key in fields}, "signedBy": row.get("signedBy"), **{key: row.get(key, value) for key, value in Options().model_dump().items()}}
        return {"updater": status["state"], "checking": bool(status.get("waiting") or status.get("checking")), "checkedAt": status.get("checkedAt"),
                "site": {"name": BRAND.name or SHIPPED, "origin": site_identity.ORIGIN, "current": status.get("current"), "available": status.get("available")},
                "desktop": {
                    "available": available and {key: available.get(key) for key in ("version", "builtAt", "sizeBytes")}, "outdated": reason,
                    "package": show(package), "published": show(self.packages.find(state, published.get("package"))),
                    "previous": show(self.packages.find(state, published.get("previous"))), "job": job,
                    "starter": self._shown_starter(),
                    "packages": [show(row) for row in state["packages"] if self.packages.find(state, row["id"])], "keep": state["keep"], "space": self.packages.space(state),
                    "signing": signing, "options": state["options"], "sampleReady": self.packages.sample() is not None, "stationsReady": self.packages.stations(), "examplesReady": self.packages.examples() is not None,
                    "automatic": "OFF" if not state["automatic"] else "ON" if published.get("userId") and not published.get("held") else "WAITING"}}


def create_client_programs_router(updater_folder: str | None, desktop_folder: str | None, environment: str, downloads,
                                  background: bool = False, mini_folder: str | None = None, holdings=None) -> APIRouter:
    router, updater, packages = APIRouter(prefix=PREFIX), Updater(updater_folder), DesktopPackages(desktop_folder)
    work = DesktopWork(updater, packages, environment)
    mini, copies, limits = MiniProgram(mini_folder, environment), CloudCopies(packages), DownloadLimits(desktop_folder)

    held: list = [0.0, [], []]

    async def countries(fresh: bool = False) -> list[dict]:
        """What this site has; the page asks every few seconds while it is open."""
        if holdings and (fresh or held[0] < monotonic()):
            held[:] = monotonic() + HOLDINGS_SECONDS, await holdings(), await asyncio.to_thread(shares)
        return held[1]

    async def whole() -> dict:
        value = await asyncio.to_thread(lambda: {**work.view(), "mini": mini.view()})
        try:
            page = await downloads.get()
            disks = {"any": any(channel["enabled"] for channel in page["channels"]), "version": page["version"], "behind": [
                {"name": CHANNELS[channel["id"]], "version": channel["version"]} for channel in behind(page)]}
        except SystemSettingsError:  # The rest of the page works without it.
            disks = {"any": False, "version": "", "behind": []}
        value["desktop"] |= {"disks": disks, "limits": await asyncio.to_thread(limits.view), "storage": copies.view(packages.state()), "countries": await countries(), "languages": LANGUAGES, "contents": held[2], "advanced": ADVANCED}
        return value

    async def offer(user_id: str, state: dict, release: dict) -> None:
        """The download page shows version, size and checksum of what it hands out; the desktop announces the version."""
        settings = await downloads.get()
        revision = settings.pop("revision")
        if not packages.state()["published"]:  # Up to 0.2.22 one number stood for all; from now on it is that of the own package.
            settings["channels"] = [{**channel, "version": channel.get("version") or settings["version"]} for channel in settings["channels"]]
        await downloads.save({**settings, **release}, revision, user_id)
        packages.save(state)
        copies.wake.set()

    async def put_out(state: dict, identity: str, user_id: str) -> None:
        row, before = packages.find(state, identity), state["published"] or {}
        if not before:
            settings = await downloads.get()
            state["original"] = {key: settings[key] for key in RELEASE}
        # An older package was chosen on purpose, so the newest must not take its place by itself.
        published = {"package": identity, "previous": before.get("package"), "userId": user_id, **({} if row is state["packages"][0] else {"held": True})}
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
            try:
                if time() >= work.pause_until and work.due():
                    await renew()
                elif time() >= work.pause_until and work.again and work.task.done():
                    work.start(*work.again)
            except asyncio.CancelledError:
                raise
            except HTTPException:  # The updater is busy with something else.
                pass
            except Exception:
                logging.getLogger(__name__).exception("The desktop installer could not be renewed")
                work.pause_until = time() + RETRY_SECONDS
            await asyncio.sleep(min(AUTOMATIC_SECONDS, max(5, work.pause_until - time())) if work.pause_until > time() else AUTOMATIC_SECONDS)

    if background and packages.base is not None and updater.base is not None:
        keeper: list[asyncio.Task] = []

        @router.on_event("startup")
        async def begin():
            if keeper:  # FastAPI calls this twice for a router. Two at once spoiled each other's copies (0.2.46).
                return
            keeper.extend(asyncio.create_task(work) for work in (keep_new(), copies.follow()))

        @router.on_event("shutdown")
        async def end():
            while keeper:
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

    async def fit(options: Options) -> None:
        """Refuses data that this site does not have."""
        if options.data != "NONE":
            ready = {row["code"] for row in await countries(True) if row["supported"] and row["province" if options.data == "PROVINCE" else "all"]}
            if not options.countries or set(options.countries) - ready:
                raise HTTPException(409, "DESKTOP_DATA_MISSING")
            options.countries = [row["code"] for row in held[1] if row["code"] in options.countries]
        else:
            options.countries = []
        if options.projects and "CN" not in options.countries:
            raise HTTPException(409, "DESKTOP_DATA_MISSING")

    @router.post("/desktop/generate")
    async def generate(request: Request, options: Options | None = None):
        person = person_of(request)
        if options:
            await fit(options)
        work.start(person, options, by_hand=True)
        return await whole()

    @router.post("/desktop/stop")
    async def stop(request: Request):
        person_of(request)
        work.stop()
        return await whole()

    @router.post("/desktop/options")
    async def choose(request: Request, options: Options):
        """For the next installer, also one that is made by itself."""
        person_of(request)
        if packages.base is None:
            raise HTTPException(503, "DESKTOP_NOT_AVAILABLE_HERE")
        await fit(options)
        work.admit(options)
        packages.save({**packages.state(), "options": options.model_dump()})
        return await whole()

    @router.put("/desktop/sample/{name}")
    async def add_sample(request: Request, name: Literal[(*SAMPLE, *STATIONS, *EXAMPLES)]):
        person_of(request)
        if packages.base is None:
            raise HTTPException(503, "DESKTOP_NOT_AVAILABLE_HERE")
        content = b""
        async for chunk in request.stream():
            content += chunk
            if len(content) > (EXAMPLE_BYTES if name in EXAMPLES else SAMPLE_BYTES):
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

    @router.post("/desktop/keep")
    async def keep(request: Request, body: Keep):
        person_of(request)
        if packages.base is None:
            raise HTTPException(503, "DESKTOP_NOT_AVAILABLE_HERE")
        packages.save({**packages.state(), "keep": body.count})
        copies.wake.set()
        return await whole()

    @router.post("/desktop/limits")
    async def limit(request: Request, body: Limits):
        person_of(request)
        if packages.base is None:
            raise HTTPException(503, "DESKTOP_NOT_AVAILABLE_HERE")
        limits.save(body)
        return await whole()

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
        # `before`: packages that were published up to 0.2.22 carry it instead of the state.
        original = state["original"] or (row or {}).get("before") or {"version": "", "sizeBytes": 0, "sha256": ""}
        return await change(offer(person.user_id, {**state, "published": published}, {key: back[key] for key in RELEASE} if back else original))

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
    router, limits = APIRouter(), DownloadLimits(packages.base)

    @router.get(DOWNLOAD + "{identity}", include_in_schema=False)
    def download(identity: str, until: int, key: str, trial: bool = False):
        row = packages.admitted(identity, until, trial, key)
        if not row:
            raise HTTPException(404, "DOWNLOAD_LINK_EXPIRED")
        return packages.answer(row)

    @router.get(STARTER, include_in_schema=False)
    def small():
        """The small installer. It is public, so that people can pass its address on."""
        found = packages.started()
        if not found:
            raise HTTPException(404, "DOWNLOAD_UNAVAILABLE")
        return FileResponse(packages.base / "starter/starter.exe", media_type="application/vnd.microsoft.portable-executable", filename=found["fileName"],
                            headers={"Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff"})

    @router.get(WHOLE, include_in_schema=False)
    def newest(response: Response):
        """What the small installer fetches, from the address of the updates: the published package with all that was
        chosen for it, the same file as on the net disks."""
        response.headers["Cache-Control"] = "no-store"
        row = packages.offered()
        return {"sha256": row["sha256"], "sizeBytes": row["sizeBytes"]} if row else {"sha256": None, "sizeBytes": 0}

    @router.get(UPDATE, include_in_schema=False)
    def update(response: Response, form: int = 1):
        """The version on the download page and its files. Nothing here is secret: the program is public, and the
        data of the site is not among the files. Programs up to 0.2.36 know only the first form."""
        response.headers["Cache-Control"] = "no-store"
        found = packages.update()
        if not found:
            return {"version": None, "files": []}
        files = [{key: value for key, value in row.items() if key != "start"} for row in found[1]["files"]]
        return {"version": found[1]["version"], "files": files, **({"patches": found[1].get("patches", [])} if form >= 2 else {})}

    @router.get(UPDATE + "/{sha256}", include_in_schema=False)
    def update_file(request: Request, sha256: str, form: int = 1, direct: bool = False):
        """`form` 2 may be sent on to the bucket or its CDN; `direct` is for a program that could not reach that."""
        row = packages.whole(sha256)
        found = (packages.path(row), 0, row["sizeBytes"]) if row else packages.fetched(sha256)
        if not found:
            raise HTTPException(404, "DESKTOP_UPDATE_CHANGED")
        package, start, total = found
        wanted = re.fullmatch(r"bytes=(\d{1,12})-", request.headers.get("range", ""))
        first = int(wanted[1]) if wanted and int(wanted[1]) < total else 0
        refused = (limits.install if row else limits.update)(request_address(request), total - first)
        if refused:
            raise HTTPException(429, refused)
        storage = ObjectStorage.downloads() if form >= 2 and not direct else None
        if storage and packages.remote().get(row["id"] if row else "parts/" + sha256) == storage.place:
            return RedirectResponse(storage.link(STORED.format(row["id"]) if row else STORED_FILE.format(sha256), None, LINK_SECONDS), 302, {"Cache-Control": "no-store"})

        def content():
            with open(package, "rb") as file:
                file.seek(start + first)
                left = total - first
                while left and (block := file.read(min(left, 1 << 18))):
                    left -= len(block)
                    yield block
        headers = {"Content-Length": str(total - first), "Cache-Control": "no-store", "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff"}
        if first:
            headers["Content-Range"] = f"bytes {first}-{total - 1}/{total}"
        return StreamingResponse(content(), 206 if first else 200, headers, "application/octet-stream")

    return router
