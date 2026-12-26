"""The site that gives data out: who may have what, and the addresses other sites load it from.

A licence is a random code that the other site's owner enters in their admin. Only its digest is stored. Every load is
counted per day; that count is shown to the owner and is also the limit.
"""
from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import secrets
import sys
from typing import Annotated
from uuid import UUID, uuid4

import asyncpg
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field

from ..admin_staff.routes import person_of
from ..database import connect
from ..request_guard import request_address
from .build import FOLDER, LAYOUT, clock, program
from .kinds import BY_KEY, CHOICES, EVERYONE, FIRST, KINDS, SCOPE, Places

LOG = logging.getLogger(__name__)
PREFIX = "/api/v2/data-supply"
ADMIN = "/api/v2/admin/data-grants"
ISSUER_HOST = re.compile(r"https://(?:[a-z0-9-]+\.)*yhcpower\.com")
CODE = re.compile(r"YHC(?:-[A-Z2-7]{4}){8}")
ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
CHECKS_PER_DAY, BYTES_PER_DAY = 60, 3 * 1024 ** 3
SAMPLE_CHECKS_PER_DAY, SAMPLE_BYTES_PER_DAY = 5000, 60 * 1024 ** 3   # all sites together
SAMPLE_BYTES_PER_ADDRESS = 400 * 1024 ** 2
BUILD_EVERY = 600
BEIJING = timezone(timedelta(hours=8))


def gives_out(environment=os.environ) -> bool:
    """The author's own sites. Another site may still switch it on for data of its own."""
    switch = environment.get("YHCPOWER_DATA_ISSUER")
    origin = environment.get("YHCPOWER_PRODUCT_WEB_ORIGIN") or environment.get("YHCPOWER_WECHAT_LOGIN_ORIGIN") or ""
    return switch == "1" if switch else bool(ISSUER_HOST.fullmatch(origin))


def new_code() -> str:
    return "YHC-" + "-".join("".join(secrets.choice(ALPHABET) for _ in range(4)) for _ in range(8))


def code_digest(code: str) -> str:
    return hashlib.sha256(code.encode()).hexdigest()


def today() -> date:
    return datetime.now(BEIJING).date()


class Index:
    """index.json, read again when a new one was built."""

    def __init__(self, folder: Path):
        self.folder, self.stamp, self.value = folder, None, None

    def read(self) -> dict | None:
        try:
            info = (self.folder / "index.json").stat()
            if self.stamp != (stamp := (info.st_mtime_ns, info.st_size)):
                self.value, self.stamp = json.loads((self.folder / "index.json").read_text(encoding="utf-8")), stamp
        except (OSError, ValueError):
            return None
        return self.value if self.value.get("layout") == LAYOUT else None  # Another program version packed it; it is packed again soon.


def granted_parts(index: dict, kinds, provinces, sample: bool) -> dict[str, dict]:
    """The parts of the index this licence covers. What every site needs is always included, what is for members never in the sample."""
    chosen = {kind.key for kind in KINDS if kind.always} | set(kinds)
    provinces = set(provinces) or {FIRST}
    countries = {index["country"].get(item, item[:2]) for item in provinces}
    result = {}
    for name, part in index["parts"].items():
        kind, scope = name.split("/")
        # A site with one province also needs what holds for the whole country.
        if kind in chosen and kind in BY_KEY and (scope == EVERYONE or scope in countries or scope in provinces or index["country"].get(scope) in provinces):
            result[name] = part.get("sample", part) if sample else part
    return result


async def with_connection(url: str, action):
    connection = None
    try:
        connection = await connect(url, timeout=5, command_timeout=30)
        return await action(connection)
    except (asyncpg.PostgresError, OSError, TimeoutError):
        raise HTTPException(503, "DATA_SUPPLY_STORAGE_UNAVAILABLE", headers={"Cache-Control": "no-store"}) from None
    finally:
        if connection is not None:
            await connection.close()


def create_supply_router(url: str, folder: Path) -> APIRouter:
    """What other sites call. No person is signed in here; the licence code decides."""
    router, index = APIRouter(prefix=PREFIX), Index(folder)
    sample_bytes: dict[tuple[date, str], int] = {}

    def refuse(status: int, reason: str):
        raise HTTPException(status, reason, headers={"Cache-Control": "no-store"})

    async def grant(connection, request: Request):
        given = request.headers.get("authorization", "")
        if not given:
            row = await connection.fetchrow("SELECT * FROM public.data_grant WHERE sample")
        else:
            code = given.removeprefix("Bearer ").strip()
            row = await connection.fetchrow("SELECT * FROM public.data_grant WHERE code_sha256=$1", code_digest(code)) if CODE.fullmatch(code) else None
        if row is None:
            refuse(401, "DATA_CODE_UNKNOWN")
        if not row["active"]:
            refuse(403, "DATA_GRANT_STOPPED")
        if row["expires_on"] is not None and row["expires_on"] < today():
            refuse(403, "DATA_GRANT_EXPIRED")
        return row

    async def count(connection, row, request: Request, *, checks=0, files=0, size=0) -> None:
        address, sample = request_address(request), row["sample"]
        most = (SAMPLE_CHECKS_PER_DAY, SAMPLE_BYTES_PER_DAY) if sample else (CHECKS_PER_DAY, BYTES_PER_DAY)
        if sample and size:
            key = (today(), address)
            for old in [item for item in sample_bytes if item[0] != key[0]]:
                del sample_bytes[old]
            if sample_bytes.get(key, 0) + size > SAMPLE_BYTES_PER_ADDRESS:
                refuse(429, "DATA_LIMIT_TODAY")
            sample_bytes[key] = sample_bytes.get(key, 0) + size
        site = request.headers.get("x-yhcpower-site", "")
        used = await connection.fetchrow(
            "INSERT INTO public.data_grant_use(grant_id,day,checks,files,bytes,site,address) VALUES($1,$2,$3,$4,$5,$6,$7) "
            "ON CONFLICT(grant_id,day) DO UPDATE SET checks=data_grant_use.checks+$3,files=data_grant_use.files+$4,bytes=data_grant_use.bytes+$5,"
            "site=CASE WHEN $6='' THEN data_grant_use.site ELSE $6 END,address=$7,last_at=now() "
            "WHERE data_grant_use.checks+$3<=$8 AND data_grant_use.bytes+$5<=$9 RETURNING checks",
            row["grant_id"], today(), checks, files, size, site if re.fullmatch(r"https://[a-z0-9.:-]{1,200}", site) else "", address, *most)
        if used is None:
            refuse(429, "DATA_LIMIT_TODAY")

    @router.get("/manifest")
    async def manifest(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        current = index.read()

        async def read(connection):
            row = await grant(connection, request)
            if current is None:
                refuse(503, "DATA_NOT_READY")
            await count(connection, row, request, checks=1)
            return row
        row = await with_connection(url, read)
        parts = granted_parts(current, row["kinds"], row["provinces"], row["sample"])
        return {"format": current["format"], "schema": current["schema"], "builtAt": current["builtAt"], "sample": row["sample"], "name": row["name"],
                "expiresOn": row["expires_on"].isoformat() if row["expires_on"] else None,
                "kinds": [key for key in row["kinds"] if key in BY_KEY], "provinces": row["provinces"], "names": {**current["countries"], **current["provinces"]},
                "country": {code: country for code, country in current["country"].items() if code != country},
                "parts": [{"kind": name.split("/")[0], "province": name.split("/")[1], **{key: part[key] for key in ("sha256", "bytes", "units", "fileBytes")}}
                          for name, part in parts.items()]}

    async def deliver(request: Request, find) -> Path:
        current = index.read()

        async def read(connection):
            row = await grant(connection, request)
            found = find(granted_parts(current, row["kinds"], row["provinces"], row["sample"])) if current else None
            if found is None:
                refuse(404, "DATA_NOT_IN_GRANT")
            await count(connection, row, request, files=1, size=found[1])
            return found[0]
        return await with_connection(url, read)

    @router.get("/parts/{sha256}")
    async def part(sha256: str, request: Request):
        path = await deliver(request, lambda parts: next(((folder / f"{sha256}.gz", row["bytes"]) for row in parts.values() if row["sha256"] == sha256), None))
        return FileResponse(path, media_type="application/octet-stream", headers={"Cache-Control": "private, no-store"})

    @router.get("/files/{sha256}")
    async def file(sha256: str, request: Request):
        def find(parts):
            known = index.value["files"].get(sha256)
            return (Path(known[0]), known[1]) if known and any(sha256 in row["files"] for row in parts.values()) else None
        path = await deliver(request, find)
        if not path.is_file():
            refuse(404, "DATA_NOT_IN_GRANT")
        return FileResponse(path, media_type="application/octet-stream", headers={"Cache-Control": "private, no-store"})

    return router


class GrantBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Annotated[str, Field(min_length=1, max_length=80)]
    kinds: Annotated[list[str], Field(max_length=20)]
    provinces: Annotated[list[Annotated[str, Field(pattern=f"^{SCOPE}$")]], Field(min_length=1, max_length=400)]
    expiresOn: date | None = None
    active: bool = True
    note: Annotated[str, Field(max_length=500)] = ""
    expectedRevision: Annotated[int, Field(ge=0)] = 0


def create_grant_router(url: str | None, folder: Path | None, *, issuing: bool) -> APIRouter:
    """The admin page 数据授权."""
    router = APIRouter(prefix=ADMIN)

    def ready():
        if not issuing or url is None or folder is None:
            raise HTTPException(404, "DATA_ISSUER_OFF")

    async def view(connection) -> dict:
        rows = await connection.fetch(
            "SELECT g.*,u.day,u.checks,u.files,u.bytes,u.site,u.address,u.last_at,coalesce(m.bytes,0)::bigint AS month_bytes FROM public.data_grant g "
            "LEFT JOIN LATERAL (SELECT * FROM public.data_grant_use u WHERE u.grant_id=g.grant_id ORDER BY day DESC LIMIT 1) u ON true "
            "LEFT JOIN LATERAL (SELECT sum(bytes) AS bytes FROM public.data_grant_use u WHERE u.grant_id=g.grant_id AND u.day>$1) m ON true "
            "ORDER BY g.sample DESC,g.created_at DESC", today() - timedelta(days=30))
        current = Index(folder).read()
        places = await Places.read(connection)
        holds = {(current["country"].get(scope, scope)) for name in current["parts"] for kind, scope in [name.split("/")] if BY_KEY[kind].regional} if current else set()
        size = lambda row: sum(part["bytes"] + part["fileBytes"] for part in granted_parts(current, row["kinds"], row["provinces"], row["sample"]).values()) if current else None
        return {"builtAt": current["builtAt"] if current else None,
                "kinds": [{"key": kind.key, "title": kind.title, "text": kind.text, "regional": kind.regional} for kind in CHOICES],
                "countries": [{"code": code, "name": name, "ready": current is None or code in holds,
                               "provinces": [{"code": item, "name": places.names[item]} for item in sorted(places.names) if places.country[item] == code]}
                              for code, name in sorted(places.countries.items(), key=lambda row: (row[0] != FIRST, row[0]))],
                "grants": [{
                    "id": str(row["grant_id"]), "name": row["name"], "sample": row["sample"], "hint": row["code_hint"], "kinds": row["kinds"], "provinces": row["provinces"] or [FIRST],
                    "expiresOn": row["expires_on"].isoformat() if row["expires_on"] else None, "active": row["active"], "note": row["note"], "revision": row["revision"],
                    "expired": row["expires_on"] is not None and row["expires_on"] < today(), "bytes": size(row), "monthBytes": row["month_bytes"],
                    "last": {"at": row["last_at"].isoformat(), "site": row["site"], "address": row["address"]} if row["last_at"] else None,
                } for row in rows]}

    def checked(body: GrantBody) -> GrantBody:
        known = {kind.key for kind in CHOICES}
        if not body.name.strip() or not body.kinds or set(body.kinds) - known or len(set(body.kinds)) != len(body.kinds):
            raise HTTPException(422, "DATA_GRANT_INPUT")
        if EVERYONE in body.provinces:
            raise HTTPException(422, "DATA_GRANT_PROVINCE")
        return body

    def values(body: GrantBody):
        kinds = {*body.kinds, *(("climate",) if "experience" in body.kinds else ())}  # The values belong to weather rows.
        return (body.name.strip(), [kind.key for kind in CHOICES if kind.key in kinds], sorted(set(body.provinces)),
                body.expiresOn, body.active, body.note.strip())

    async def run(response: Response, action):
        ready()
        response.headers["Cache-Control"] = "no-store"
        return await with_connection(url, action)

    @router.get("")
    async def read(request: Request, response: Response):
        person_of(request)
        return await run(response, view)

    @router.post("")
    async def create(request: Request, response: Response, body: GrantBody):
        person_of(request)
        body, code = checked(body), new_code()

        async def action(connection):
            await connection.execute("INSERT INTO public.data_grant(grant_id,name,kinds,provinces,expires_on,active,note,code_sha256,code_hint) "
                                     "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)", uuid4(), *values(body), code_digest(code), code[-4:])
            return {**await view(connection), "code": code}
        return await run(response, action)

    @router.put("/{grant_id}")
    async def change(request: Request, response: Response, grant_id: UUID, body: GrantBody):
        person_of(request)
        body = checked(body)

        async def action(connection):
            done = await connection.fetchval("UPDATE public.data_grant SET name=$2,kinds=$3,provinces=$4,expires_on=$5,active=$6,note=$7,revision=revision+1,updated_at=now() "
                                             "WHERE grant_id=$1 AND revision=$8 RETURNING revision", grant_id, *values(body), body.expectedRevision)
            if done is None:
                raise HTTPException(409, "DATA_GRANT_CHANGED")
            return await view(connection)
        return await run(response, action)

    @router.post("/{grant_id}/code")
    async def renew(request: Request, response: Response, grant_id: UUID):
        """For a lost code. The old one stops working at once."""
        person_of(request)
        code = new_code()

        async def action(connection):
            done = await connection.fetchval("UPDATE public.data_grant SET code_sha256=$2,code_hint=$3,revision=revision+1,updated_at=now() "
                                             "WHERE grant_id=$1 AND NOT sample RETURNING revision", grant_id, code_digest(code), code[-4:])
            if done is None:
                raise HTTPException(404, "DATA_GRANT_UNKNOWN")
            return {**await view(connection), "code": code}
        return await run(response, action)

    return router


async def keep_packed(url: str, folder: Path, stop: asyncio.Event) -> None:
    """Packs again after something was published, not more often than every ten minutes."""
    while not stop.is_set():
        try:
            connection = await connect(url, timeout=5, command_timeout=30)
            try:
                sequence, schema = await clock(connection), await connection.fetchval("SELECT max(version) FROM public.schema_migration")
            finally:
                await connection.close()
            current = Index(folder).read()
            if current is None or (current["sequence"], current["schema"], current.get("program")) != (sequence, schema, program()):
                process = await asyncio.create_subprocess_exec("nice", "-n", "10", sys.executable, "-m", "yhcpower_platform.data_supply.build",
                                                               env={**os.environ, "DATABASE_URL": url, FOLDER: str(folder)}, stderr=asyncio.subprocess.PIPE)
                _, errors = await process.communicate()
                if process.returncode:
                    LOG.warning("data_supply build failed: %s", errors.decode(errors="replace")[-500:])
        except Exception as error:  # The next round tries again.
            LOG.warning("data_supply build failed: %s", type(error).__name__)
        try:
            await asyncio.wait_for(stop.wait(), BUILD_EVERY)
        except TimeoutError:
            pass
