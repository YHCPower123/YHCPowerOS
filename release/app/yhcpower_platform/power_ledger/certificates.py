"""绿证 of one project, registered by whoever answers for it: what was issued, what left the project and what was used.

A register only: nothing can be bought or sold here, and there are no prices. It is the table of the carbon ledger
(power_green_use), so one number is taken once on the whole platform. What was sold, and what was bought and used, counts in the
carbon month as when the admin writes it down: a booked month gets a new revision, its old text stays. What was issued, and what
the own consumer used of it, never changes a carbon month."""
from __future__ import annotations

from datetime import date
import hashlib
import json
from typing import Annotated, Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from ..account_access.routes import signed_in
from ..build_records import storage
from ..build_records.routes import KINDS, MOST_FILE, PROJECTS, refuse, retired_in, role_in, room_for, room_of, send_file, with_connection
from ..power_sale.routes import MONTH, first_of
from ..settlement.rules import month_of, today
from . import carbon
from .ledger import LedgerError
from .repository import PowerLedgerRepository

ISSUED, KEPT = "CERT_ISSUED", "CERT_KEPT"
MOST, MOST_FILES = 5000, 5
Number = Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^[0-9A-Za-z-]{4,60}$")]
Day = Annotated[date, Field(ge=date(2000, 1, 1), le=date(2099, 12, 31))]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CertificateBody(Strict):
    kind: Literal["CERT_ISSUED", "CERT_SOLD", "CERT_USED", "CERT_KEPT"]
    month: Annotated[str, StringConstraints(pattern=MONTH)]
    document: Number
    count: Annotated[int, Field(ge=1, le=9_000_000)]   # One certificate stands for 1 MWh.
    day: Day
    validUntil: Day | None = None

    @model_validator(mode="after")
    def days(self):
        if self.validUntil and (self.kind != ISSUED or self.validUntil < self.day):
            raise ValueError("BUILD_GREEN_DAYS")
        return self


class Handled(Strict):
    handled: bool


def iso(value) -> str | None:
    return value.isoformat() if value else None


async def rows_of(connection, project: UUID) -> list[dict]:
    """What is registered, the latest month first; also what was taken back."""
    files: dict[UUID, list] = {}
    for row in await connection.fetch("SELECT f.* FROM public.green_file f JOIN public.power_green_use u USING(use_id) WHERE u.project_id=$1 ORDER BY f.uploaded_at,f.file_id", project):
        files.setdefault(row["use_id"], []).append({"id": str(row["file_id"]), "name": row["name"], "mime": row["mime"], "bytes": row["bytes"], "sha256": row["sha256"], "onServer": row["content_gone_at"] is None})
    return [{"id": str(row["use_id"]), "kind": row["kind"], "month": month_of(row["month"]), "document": row["document"], "wh": row["wh"], "day": iso(row["day"]), "validUntil": iso(row["valid_until"]),
             "handledOn": iso(row["handled_on"]), "void": row["void_at"] is not None, "byOwner": row["by_owner"], "createdAt": iso(row["created_at"]), "files": files.get(row["use_id"], [])}
            for row in await connection.fetch("SELECT * FROM public.power_green_use WHERE project_id=$1 ORDER BY month DESC,kind,document,created_at", project)]


async def overview(connection, ledger: PowerLedgerRepository, user: UUID, project: UUID) -> dict:
    if await role_in(connection, user, project) != "ANSWERS":
        refuse(403, "BUILD_GREEN_NOT_ALLOWED")
    booked = await ledger._booked(connection, project)
    months = []
    for month, days in sorted((await ledger._finished(connection, project)).items(), reverse=True):
        sums = [json.loads(day["sums"]) for day in days]
        months.append({"month": month, **{name: sum(row[key] for row in sums) for name, key in (("pvWh", "PV"), ("outWh", "pvOut"), ("boughtWh", "IN"))},
                       "revision": booked[month]["revision"] if month in booked else 0})
    retired = await retired_in(connection, project)
    return {"canChange": not retired, "retired": retired, "today": iso(today()), "months": months, "items": await rows_of(connection, project)}


async def add(connection, ledger: PowerLedgerRepository, user: UUID, project: UUID, body: CertificateBody):
    if body.day > today():
        refuse(422, "BUILD_GREEN_DAYS")
    if body.month >= month_of(today()):
        refuse(409, "BUILD_GREEN_MONTH_OPEN")
    if await connection.fetchval("SELECT count(*) FROM public.power_green_use WHERE project_id=$1", project) >= MOST:
        refuse(409, "BUILD_GREEN_TOO_MANY")
    wh, leaves = body.count * carbon.MWH, (carbon.SOLD, KEPT)
    # Of all projects: whose number it is already.
    known = {row["kind"]: row for row in await connection.fetch("SELECT kind,wh,project_id FROM public.power_green_use WHERE upper(document)=$1 AND void_at IS NULL", body.document)}
    if body.kind in known or body.kind in leaves and any(kind in known for kind in leaves) or body.kind in (carbon.USED, KEPT) and (carbon.USED in known or KEPT in known):
        refuse(409, "BUILD_GREEN_TAKEN")
    if body.kind in (ISSUED, *leaves):   # Issued for one project, and it leaves the same one.
        others = [known[kind] for kind in (ISSUED, *leaves) if kind in known]
        if any(row["project_id"] != project for row in others):
            refuse(409, "BUILD_GREEN_TAKEN")
        if any(row["wh"] < wh if body.kind != ISSUED else row["wh"] > wh for row in others):
            refuse(409, "BUILD_GREEN_TOO_MUCH")
    # Used on the own site is CERT_KEPT; as a bought one it would lower the emissions a second time.
    other = {carbon.USED: ISSUED, ISSUED: carbon.USED}.get(body.kind)
    if other in known and known[other]["project_id"] == project:
        refuse(409, "BUILD_GREEN_OWN")
    if body.kind in (carbon.SOLD, carbon.USED):
        days = (await ledger._finished(connection, project)).get(body.month)
        uses = [*(await ledger._uses(connection, project)).get(body.month, []), (body.kind, wh, body.document)]
        if days and not carbon.green_fits({key: sum(json.loads(day["sums"])[key] for day in days) for key in ("IN", "pvOut")}, uses):
            refuse(409, "BUILD_GREEN_TOO_MUCH")
    try:
        async with connection.transaction():
            await connection.execute("INSERT INTO public.power_green_use(project_id,month,kind,wh,document,day,valid_until,by_owner,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,true,$8)",
                                     project, first_of(body.month), body.kind, wh, body.document, body.day, body.validUntil, user)
    except asyncpg.UniqueViolationError:   # Somebody else was faster.
        refuse(409, "BUILD_GREEN_TAKEN")
    if body.kind in (carbon.SOLD, carbon.USED):
        await ledger._book(connection, project)


def create_certificate_router(url: str, accounts, web=None) -> APIRouter:
    router, owner, ledger = APIRouter(), signed_in(accounts, web), PowerLedgerRepository(url)
    BASE = PROJECTS + "/{project}/green"

    async def person(request: Request) -> UUID:
        user = await owner(request)
        if user is None:
            refuse(401, "ACCOUNT_SIGN_IN_REQUIRED")
        return user

    async def answering(connection, user: UUID, project: UUID):
        if await role_in(connection, user, project, lock=True) != "ANSWERS":
            refuse(403, "BUILD_GREEN_NOT_ALLOWED")

    async def run(project: UUID, request: Request, response: Response, action=None):
        user = await person(request)
        response.headers["Cache-Control"] = "private, no-store"

        async def work(connection):
            if action:
                await answering(connection, user, project)
                await action(connection, user)
            return await overview(connection, ledger, user, project)
        try:
            return await with_connection(url, work)
        except LedgerError as error:
            refuse(error.status, error.code)

    async def own(connection, project: UUID, use: UUID):
        """One that was registered here and stands; those of the admin are changed there."""
        row = await connection.fetchrow("SELECT * FROM public.power_green_use WHERE project_id=$1 AND use_id=$2 AND void_at IS NULL FOR UPDATE", project, use)
        if row is None:
            refuse(404, "BUILD_GREEN_UNKNOWN")
        if not row["by_owner"]:
            refuse(409, "BUILD_GREEN_BY_PLATFORM")
        return row

    @router.get(BASE)
    async def read(project: UUID, request: Request, response: Response):
        return await run(project, request, response)

    @router.post(BASE)
    async def register(project: UUID, body: CertificateBody, request: Request, response: Response):
        return await run(project, request, response, lambda connection, user: add(connection, ledger, user, project, body))

    @router.put(BASE + "/{use}")
    async def handle(project: UUID, use: UUID, body: Handled, request: Request, response: Response):
        """The end of its days was dealt with; the reminder stops."""
        async def action(connection, user):
            await own(connection, project, use)
            await connection.execute("UPDATE public.power_green_use SET handled_on=$2 WHERE use_id=$1", use, today() if body.handled else None)
        return await run(project, request, response, action)

    @router.delete(BASE + "/{use}")
    async def void(project: UUID, use: UUID, request: Request, response: Response):
        """Taken back because it was wrong. The line stays and the number is free again."""
        async def action(connection, user):
            row = await own(connection, project, use)
            if row["kind"] == ISSUED and await connection.fetchval("SELECT 1 FROM public.power_green_use WHERE project_id=$1 AND document=$2 AND kind=ANY($3) AND void_at IS NULL LIMIT 1", project, row["document"], [carbon.SOLD, KEPT]):
                refuse(409, "BUILD_GREEN_LEFT")
            await connection.execute("UPDATE public.power_green_use SET void_at=now() WHERE use_id=$1", use)
            if row["kind"] in (carbon.SOLD, carbon.USED):
                await ledger._book(connection, project)
        return await run(project, request, response, action)

    @router.post(BASE + "/{use}/files")
    async def add_file(project: UUID, use: UUID, request: Request, response: Response, name: str = Query(min_length=1, max_length=120)):
        """The body is the file itself; its kind is told by Content-Type. As in 工程记录: first the permission, then the content, then the entry."""
        user = await person(request)
        mime = request.headers.get("content-type", "").split(";")[0].strip().lower()
        if mime not in KINDS:
            refuse(415, "BUILD_FILE_KIND")
        body = bytearray()
        async for chunk in request.stream():
            body += chunk
            if len(body) > MOST_FILE:
                refuse(413, "BUILD_FILE_TOO_LARGE")
        if not body:
            refuse(422, "BUILD_FILE_EMPTY")
        data = bytes(body)
        sha256, place = hashlib.sha256(data).hexdigest(), storage.place_now()

        async def allowed(connection):
            await answering(connection, user, project)
            await own(connection, project, use)
            if await connection.fetchval("SELECT count(*) FROM public.green_file WHERE use_id=$1", use) >= MOST_FILES:
                refuse(409, "BUILD_GREEN_TOO_MANY")
            payer = (await room_of(connection, project))["payer"]
            return payer, (await room_for(connection, payer, len(data), place, sha256))["keepDays"], await connection.fetchval("SELECT clock_timestamp()")

        async def keep():
            try:
                await storage.keep(place, sha256, data)
            except storage.ContentError:
                refuse(503, "BUILD_FILE_NOT_KEPT")
        _, _, asked = await with_connection(url, allowed)
        await keep()

        async def work(connection):
            payer, days, _ = await allowed(connection)
            if await connection.fetchval("SELECT EXISTS(SELECT 1 FROM public.kept_file WHERE place=$1 AND sha256=$2 AND content_gone_at>=$3)", place, sha256, asked):
                await keep()
            await connection.execute("INSERT INTO public.green_file(use_id,name,mime,bytes,sha256,place,account_id,keep_until) VALUES($1,$2,$3,$4,$5,$6,$7,now()+make_interval(days=>$8::integer))",
                                     use, name.strip() or "file", mime, len(data), sha256, place, payer, days)
        await with_connection(url, work)
        return await run(project, request, response)

    @router.get(BASE + "/files/{file}")
    async def read_file(project: UUID, file: UUID, request: Request, response: Response):
        user = await person(request)

        async def work(connection):
            if await role_in(connection, user, project) != "ANSWERS":
                refuse(403, "BUILD_GREEN_NOT_ALLOWED")
            return await connection.fetchrow("SELECT f.* FROM public.green_file f JOIN public.power_green_use u USING(use_id) WHERE f.file_id=$1 AND u.project_id=$2", file, project)
        return await send_file(await with_connection(url, work))
    return router
