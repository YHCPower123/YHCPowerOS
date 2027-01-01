"""工程记录 of a project: one list of steps, each with a form, photos from the site and files.

The list is copied from a template when the work begins, so a later change of the template never touches a project.
Everybody in the project's team writes down what was done; the owner of the project, or who manages the team,
starts the list and confirms the steps. Records only: no schedule, no cost, no approval chain.
No entry is deleted. A wrong photo or file is marked void and stays, with who did it and when. The content of a file is on the
server for a while only (clearing.py); its final place is the user's own computer."""
from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal
import hashlib
import json
import logging
import secrets
import time
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from ..account_access.routes import signed_in
from ..admin_staff.routes import person_of
from ..database import connect
from . import storage
from .limits import MOST_FILE, SITE

LOG = logging.getLogger(__name__)
PROJECTS, TEMPLATES, ADMIN = "/api/v2/account/projects", "/api/v2/account/build-templates", "/api/v2/admin/build-templates"
MINI = "/api/v2/account/web-login/mini/build"
MOST_STEPS, MOST_TEAM_TEMPLATES = 40, 30
KINDS = {"image/jpeg": "PHOTO", "image/png": "PHOTO", "image/webp": "PHOTO", "application/pdf": "FILE",
         "application/msword": "FILE", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "FILE",
         "application/vnd.ms-excel": "FILE", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "FILE"}
OrderKind = Literal["INSPECT", "CLEAN", "REPAIR", "OTHER"]
MOST_ORDERS = 2000   # Of one project.
Kind = Literal["CI", "GROUND", "WIND", "STORAGE", "CHARGING", "HOUSEHOLD", "MIXED"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class FieldOf(Strict):
    label: Annotated[str, Field(min_length=1, max_length=30)]
    type: Literal["TEXT", "NUMBER", "DATE"] = "TEXT"


class StepOf(Strict):
    name: Annotated[str, Field(min_length=1, max_length=40)]
    hint: Annotated[str, Field(max_length=200)] = ""
    mark: Literal["SIGN", "GRID"] | None = None
    photos: bool = True
    fields: Annotated[list[FieldOf], Field(max_length=20)] = []


class TemplateBody(Strict):
    name: Annotated[str, Field(min_length=1, max_length=40)]
    kind: Kind
    use: Literal["BUILD", "ORDER"] = "BUILD"   # For 工程记录, or for work orders.
    steps: Annotated[list[StepOf], Field(min_length=1, max_length=MOST_STEPS)]


class StartBody(Strict):
    templateId: UUID


class OrderBody(Strict):
    kind: OrderKind
    title: Annotated[str, Field(min_length=1, max_length=60)]
    plannedOn: date | None = None
    assignedTo: UUID | None = None


class NewOrder(OrderBody):
    templateId: UUID


class StepBody(Strict):
    """What was written down for a step. `confirmed` is for who answers for the project."""
    answers: Annotated[dict[Annotated[str, Field(max_length=30)], Annotated[str, Field(max_length=300)]], Field(max_length=20)] = {}
    note: Annotated[str, Field(max_length=1000)] = ""
    state: Literal["TODO", "DOING", "DONE"]
    confirmed: bool | None = None


class NewStep(StepOf):
    after: Annotated[int, Field(ge=0, le=200)]   # 0: before the first.


def refuse(status: int, reason: str):
    raise HTTPException(status, reason, headers={"Cache-Control": "no-store"})


async def with_connection(url: str, action):
    connection = None
    try:
        connection = await connect(url, timeout=5, command_timeout=60)
        async with connection.transaction():
            return await action(connection)
    except (asyncpg.PostgresError, OSError, TimeoutError) as error:
        LOG.warning("build records storage: %s", type(error).__name__)
        raise HTTPException(503, "BUILD_UNAVAILABLE", headers={"Cache-Control": "no-store"}) from None
    finally:
        if connection is not None:
            await connection.close()


def decoded(value):
    return json.loads(value) if isinstance(value, str) else value


async def room_for(connection, payer: UUID, size: int, place: str, sha256: str) -> dict:
    """Refuses a file that whoever pays for the space has no room for. One upload at a time decides about the shared room."""
    await connection.execute("SELECT pg_advisory_xact_lock(192)")
    room = decoded(await connection.fetchval("SELECT public.build_space_terms($1)", payer))
    if size > room["fileBytes"]:
        refuse(413, "BUILD_FILE_TOO_LARGE")
    if await connection.fetchval("SELECT public.build_space_used($1)", payer) + size > room["mostBytes"]:
        refuse(409, "BUILD_STORAGE_FULL")
    if place == storage.DISK:
        site = await connection.fetchval("SELECT coalesce(sum(bytes),0) FROM (SELECT DISTINCT sha256,bytes FROM public.kept_file WHERE place=$1 AND sha256<>$2 AND content_gone_at IS NULL) kept", place, sha256)
        if site + size > SITE:
            LOG.warning("build records: the room of the whole site is used up")
            refuse(409, "BUILD_SITE_STORAGE_FULL")
    return room


async def send_file(row) -> Response:
    if row is None:
        refuse(404, "BUILD_FILE_UNKNOWN")
    if row["content_gone_at"] is not None:
        refuse(410, "BUILD_FILE_NOT_ON_SERVER")
    try:
        data = await storage.fetch(row["place"], row["sha256"])
    except storage.ContentError:
        refuse(503, "BUILD_FILE_UNREADABLE")
    return Response(data, media_type=row["mime"], headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
                    "Content-Disposition": f"{'inline' if row['mime'].startswith('image/') else 'attachment'}; filename*=UTF-8''{quote(row['name'])}"})


def template_view(row, team: UUID | None = None) -> dict:
    return {"id": str(row["template_id"]), "name": row["name"], "kind": row["kind"], "use": row["use"], "steps": decoded(row["steps"]), "own": row["team_id"] is not None,
            "updatedAt": row["updated_at"].isoformat()}


async def role_in(connection, user: UUID, project: UUID, *, lock=False, write=False) -> str:
    """Refuses to change a project that is out of service; `lock` is for changes too. ANSWERS: the owner of the project or who manages its team. WRITES: another member of that team. Otherwise the project is unknown."""
    row = await connection.fetchrow(
        "SELECT p.owner_user_id=$2 AS own,p.retired_on,(SELECT m.role FROM public.team_member m WHERE m.user_id=$2 AND m.team_id=p.team_id) AS role "
        "FROM public.platform_project p WHERE p.project_id=$1 AND NOT p.sample" + (" FOR UPDATE OF p" if lock else ""), project, user)
    if row is None or not (row["own"] or row["role"]):
        refuse(404, "PROJECT_UNKNOWN")
    if (lock or write) and row["retired_on"]:
        refuse(409, "PROJECT_RETIRED")
    return "ANSWERS" if row["own"] or row["role"] in ("OWNER", "ADMIN") else "WRITES"


async def retired_in(connection, project: UUID) -> bool:
    return await connection.fetchval("SELECT retired_on IS NOT NULL FROM public.platform_project WHERE project_id=$1", project)


async def room_of(connection, project: UUID) -> dict:
    """The room this project shares: that of the owner of its team, otherwise of its owner, for all their projects together.
    keepDays: how long the content of a file stays on the server, None for as long as the project."""
    payer = await connection.fetchval("SELECT coalesce(t.owner_user_id,p.owner_user_id) FROM public.platform_project p LEFT JOIN public.team t USING(team_id) WHERE p.project_id=$1", project)
    return {**decoded(await connection.fetchval("SELECT public.build_space_terms($1)", payer)), "payer": payer,
            "usedBytes": await connection.fetchval("SELECT public.build_space_used($1)", payer)}


# How far a work order is: what its steps say together.
ORDER_STATE = ("CASE WHEN bool_and(s.confirmed_at IS NOT NULL) THEN 'CONFIRMED' WHEN bool_and(s.state='DONE') THEN 'DONE' WHEN bool_or(s.state<>'TODO') THEN 'DOING' ELSE 'TODO' END")
ORDERS = (f"SELECT o.*,p.name AS project_name,a.display_name AS person,c.display_name AS creator,count(*) AS steps,count(*) FILTER (WHERE s.state='DONE') AS done,{ORDER_STATE} AS state,"
          "CASE WHEN count(*)=1 THEN min(s.step_id::text) END AS only_step FROM public.work_order o JOIN public.platform_project p USING(project_id) JOIN public.build_step s USING(work_order_id) "
          "LEFT JOIN public.team_person a ON a.user_id=o.assigned_to LEFT JOIN public.team_person c ON c.user_id=o.created_by ")
ORDERS_BY = " GROUP BY o.work_order_id,p.name,a.display_name,c.display_name "


PROJECTS_BUILT = ("SELECT p.project_id,p.project_code,p.name,p.place,count(*) AS steps,count(*) FILTER (WHERE s.state='DONE') AS done FROM public.platform_project p JOIN public.build_step s USING(project_id) "
                  "WHERE s.work_order_id IS NULL AND {} GROUP BY p.project_id ORDER BY max(s.updated_at) DESC LIMIT 200")


def order_view(row, user: UUID, role: str) -> dict:
    return {"id": str(row["work_order_id"]), "kind": row["kind"], "title": row["title"], "plannedOn": row["planned_on"].isoformat() if row["planned_on"] else None,
            "assignedTo": str(row["assigned_to"]) if row["assigned_to"] else None, "person": row["person"] or "", "mine": row["assigned_to"] == user, "by": row["creator"] or "",
            "createdAt": row["created_at"].isoformat(), "state": row["state"], "steps": row["steps"], "done": row["done"], "canChange": row["state"] != "CONFIRMED" and (role == "ANSWERS" or row["created_by"] == user)}


async def record(connection, user: UUID, project: UUID, order: UUID | None = None) -> dict:
    """The steps of the 工程记录, or those of one work order."""
    role, retired = await role_in(connection, user, project), await retired_in(connection, project)
    about = None
    if order is not None:
        about = await connection.fetchrow(ORDERS + "WHERE o.project_id=$1 AND o.work_order_id=$2" + ORDERS_BY, project, order)
        if about is None:
            refuse(404, "BUILD_ORDER_UNKNOWN")
    steps = await connection.fetch("SELECT s.*,d.display_name AS done_name,c.display_name AS confirmed_name FROM public.build_step s "
                                   "LEFT JOIN public.team_person d ON d.user_id=s.done_by LEFT JOIN public.team_person c ON c.user_id=s.confirmed_by "
                                   "WHERE s.project_id=$1 AND s.work_order_id IS NOT DISTINCT FROM $2 ORDER BY s.position", project, order)
    files = await connection.fetch("SELECT f.file_id,f.step_id,f.kind,f.name,f.mime,f.bytes,f.sha256,f.taken_at,f.longitude,f.latitude,f.uploaded_at,f.void_at,f.keep_until,f.content_gone_at,u.display_name AS by "
                                   "FROM public.build_file f JOIN public.build_step s USING(step_id) LEFT JOIN public.team_person u ON u.user_id=f.uploaded_by "
                                   "WHERE s.project_id=$1 AND s.work_order_id IS NOT DISTINCT FROM $2 ORDER BY f.uploaded_at,f.file_id", project, order)
    room = await room_of(connection, project)
    of = {}
    for row in files:
        of.setdefault(row["step_id"], []).append({
            "id": str(row["file_id"]), "kind": row["kind"], "name": row["name"], "mime": row["mime"], "bytes": row["bytes"], "sha256": row["sha256"],
            "takenAt": row["taken_at"].isoformat() if row["taken_at"] else None, "longitude": float(row["longitude"]) if row["longitude"] is not None else None,
            "latitude": float(row["latitude"]) if row["latitude"] is not None else None, "uploadedAt": row["uploaded_at"].isoformat(), "by": row["by"] or "", "void": row["void_at"] is not None,
            # On the server until then; None: as long as the project. Paying in the meantime keeps it.
            "onServer": row["content_gone_at"] is None, "keepUntil": row["keep_until"].isoformat() if row["keep_until"] and room["keepDays"] is not None else None})
    return {"started": bool(steps), "retired": retired, "canConfirm": role == "ANSWERS" and not retired, "usedBytes": room["usedBytes"], "mostBytes": room["mostBytes"], "mostFileBytes": room["fileBytes"],
            "keepDays": room["keepDays"], "ownRoom": room["payer"] == user, "order": order_view(about, user, role) if about else None,   # ownRoom: who may buy more room for this project.
            "steps": [{"id": str(row["step_id"]), "position": row["position"], "name": row["name"], "hint": row["hint"], "mark": row["mark"], "photos": row["photos"],
                       "fields": decoded(row["fields"]), "answers": decoded(row["answers"]), "note": row["note"], "state": row["state"],
                       "doneAt": row["done_at"].isoformat() if row["done_at"] else None, "doneBy": row["done_name"] or "",
                       "confirmedAt": row["confirmed_at"].isoformat() if row["confirmed_at"] else None, "confirmedBy": row["confirmed_name"] or "",
                       "files": of.get(row["step_id"], [])} for row in steps]}


def create_build_router(url: str, accounts, web=None, owner=None) -> APIRouter:
    router, owner = APIRouter(), owner or signed_in(accounts, web)

    async def signed(request: Request, response: Response) -> UUID:
        user = await owner(request)
        if user is None:
            refuse(401, "ACCOUNT_SIGN_IN_REQUIRED")
        response.headers["Cache-Control"] = "private, no-store"
        return user

    async def run(project: UUID, request: Request, response: Response, action=None):
        user = await signed(request, response)

        async def work(connection):
            # An action on a step says which work order it belongs to; the answer is that list of steps.
            return await record(connection, user, project, await action(connection, user) if action else None)
        return await with_connection(url, work)

    async def step_of(connection, project: UUID, step: UUID):
        row = await connection.fetchrow("SELECT * FROM public.build_step WHERE step_id=$1 AND project_id=$2 FOR UPDATE", step, project)
        if row is None:
            refuse(404, "BUILD_STEP_UNKNOWN")
        return row

    async def copy_steps(connection, user: UUID, project: UUID, template: UUID, use: str, order: UUID | None = None):
        row = await connection.fetchrow("SELECT steps FROM public.build_template WHERE template_id=$1 AND use=$3 AND (team_id IS NULL OR team_id=(SELECT team_id FROM public.team_member WHERE user_id=$2))",
                                        template, user, use)
        if row is None:
            refuse(404, "BUILD_TEMPLATE_UNKNOWN")
        for position, step in enumerate(decoded(row["steps"]), 1):
            await connection.execute("INSERT INTO public.build_step(project_id,work_order_id,position,name,hint,mark,photos,fields) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)", project, order, position,
                                     step["name"], step.get("hint", ""), step.get("mark"), step.get("photos", True), json.dumps(step.get("fields", []), ensure_ascii=False))

    async def open_stage(connection, user: UUID, project: UUID, stage: str):
        existing = [row["stage"] for row in await connection.fetch("SELECT stage FROM public.project_stage WHERE project_id=$1", project)]
        if stage not in existing:
            from ..projects.routes import is_late
            await connection.execute("INSERT INTO public.project_stage(project_id,stage,opened_by,late) VALUES($1,$2,$3,$4)", project, stage, user, is_late(stage, existing))

    # Templates: those of the platform and those of the own team.
    async def templates(connection, user: UUID) -> dict:
        team = await connection.fetchrow("SELECT team_id,role FROM public.team_member WHERE user_id=$1", user)
        rows = await connection.fetch("SELECT * FROM public.build_template WHERE team_id IS NULL OR team_id=$1 ORDER BY use,team_id IS NULL,kind,name", team["team_id"] if team else None)
        return {"templates": [template_view(row) for row in rows], "canKeepOwn": team is not None and team["role"] in ("OWNER", "ADMIN")}

    async def own_team(connection, user: UUID) -> UUID:
        team = await connection.fetchrow("SELECT team_id,role FROM public.team_member WHERE user_id=$1", user)
        if team is None or team["role"] not in ("OWNER", "ADMIN"):
            refuse(403, "BUILD_TEMPLATE_NOT_ALLOWED")
        return team["team_id"]

    @router.get(TEMPLATES)
    async def read_templates(request: Request, response: Response):
        user = await signed(request, response)
        return await with_connection(url, lambda connection: templates(connection, user))

    @router.post(TEMPLATES)
    async def add_template(body: TemplateBody, request: Request, response: Response):
        """A team's own template: made from nothing or from a copy that the page filled in."""
        user = await signed(request, response)

        async def action(connection):
            team = await own_team(connection, user)
            if await connection.fetchval("SELECT count(*) FROM public.build_template WHERE team_id=$1", team) >= MOST_TEAM_TEMPLATES:
                refuse(409, "BUILD_TEMPLATE_TOO_MANY")
            if await connection.fetchval("SELECT 1 FROM public.build_template WHERE team_id=$1 AND name=$2", team, body.name):
                refuse(409, "BUILD_TEMPLATE_NAME_TAKEN")
            await connection.execute("INSERT INTO public.build_template(use,team_id,kind,name,steps,updated_by) VALUES($1,$2,$3,$4,$5::jsonb,$6)", body.use, team, body.kind, body.name,
                                     json.dumps([step.model_dump() for step in body.steps], ensure_ascii=False), str(user))
            return await templates(connection, user)
        return await with_connection(url, action)

    @router.put(TEMPLATES + "/{template}")
    async def save_template(template: UUID, body: TemplateBody, request: Request, response: Response):
        user = await signed(request, response)

        async def action(connection):
            team = await own_team(connection, user)
            if await connection.fetchval("SELECT 1 FROM public.build_template WHERE team_id=$1 AND name=$2 AND template_id<>$3", team, body.name, template):
                refuse(409, "BUILD_TEMPLATE_NAME_TAKEN")
            if await connection.fetchval("UPDATE public.build_template SET kind=$3,name=$4,steps=$5::jsonb,updated_at=now(),updated_by=$6,use=$7 WHERE template_id=$1 AND team_id=$2 RETURNING 1",
                                         template, team, body.kind, body.name, json.dumps([step.model_dump() for step in body.steps], ensure_ascii=False), str(user), body.use) is None:
                refuse(404, "BUILD_TEMPLATE_UNKNOWN")
            return await templates(connection, user)
        return await with_connection(url, action)

    @router.delete(TEMPLATES + "/{template}")
    async def drop_template(template: UUID, request: Request, response: Response):
        user = await signed(request, response)

        async def action(connection):
            await connection.execute("DELETE FROM public.build_template WHERE template_id=$1 AND team_id=$2", template, await own_team(connection, user))
            return await templates(connection, user)
        return await with_connection(url, action)

    # The record of one project.
    @router.get(PROJECTS + "/{project}/build")
    async def read(project: UUID, request: Request, response: Response):
        return await run(project, request, response)

    @router.post(PROJECTS + "/{project}/build")
    async def start(project: UUID, body: StartBody, request: Request, response: Response):
        """Copies the steps of a template into the project and opens its building stage."""
        async def action(connection, user):
            if await role_in(connection, user, project, lock=True) != "ANSWERS":
                refuse(403, "BUILD_NOT_ALLOWED")
            if await connection.fetchval("SELECT 1 FROM public.build_step WHERE project_id=$1 AND work_order_id IS NULL LIMIT 1", project):
                refuse(409, "BUILD_STARTED")
            await copy_steps(connection, user, project, body.templateId, "BUILD")
            await open_stage(connection, user, project, "BUILD")
        return await run(project, request, response, action)

    @router.post(PROJECTS + "/{project}/build/steps")
    async def add_step(project: UUID, body: NewStep, request: Request, response: Response):
        """A step that the template did not have."""
        async def action(connection, user):
            if await role_in(connection, user, project, lock=True) != "ANSWERS":
                refuse(403, "BUILD_NOT_ALLOWED")
            count = await connection.fetchval("SELECT count(*) FROM public.build_step WHERE project_id=$1 AND work_order_id IS NULL", project)
            if count == 0:
                refuse(409, "BUILD_NOT_STARTED")
            if count >= 200 or body.after > count:
                refuse(409, "BUILD_STEP_PLACE")
            await connection.execute("UPDATE public.build_step SET position=position+1 WHERE project_id=$1 AND work_order_id IS NULL AND position>$2", project, body.after)
            await connection.execute("INSERT INTO public.build_step(project_id,position,name,hint,mark,photos,fields) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)", project, body.after + 1,
                                     body.name, body.hint, body.mark, body.photos, json.dumps([field.model_dump() for field in body.fields], ensure_ascii=False))
        return await run(project, request, response, action)

    @router.put(PROJECTS + "/{project}/build/steps/{step}")
    async def save_step(project: UUID, step: UUID, body: StepBody, request: Request, response: Response):
        async def action(connection, user):
            role, row = await role_in(connection, user, project, write=True), await step_of(connection, project, step)
            labels = {field["label"] for field in decoded(row["fields"])}
            if not set(body.answers) <= labels:
                refuse(422, "BUILD_ANSWER_UNKNOWN")
            if body.confirmed is not None and role != "ANSWERS":
                refuse(403, "BUILD_NOT_ALLOWED")
            confirmed = row["confirmed_at"] is not None if body.confirmed is None else body.confirmed
            if row["confirmed_at"] is not None and confirmed and (body.state != "DONE" or body.answers != decoded(row["answers"]) or body.note != row["note"]):
                refuse(409, "BUILD_STEP_CONFIRMED")   # First take the confirmation back, then change.
            if confirmed and body.state != "DONE":
                refuse(409, "BUILD_STEP_NOT_DONE")
            done = body.state == "DONE"
            await connection.execute(
                "UPDATE public.build_step SET answers=$2::jsonb,note=$3,state=$4,done_by=CASE WHEN NOT $5 THEN NULL WHEN state='DONE' THEN done_by ELSE $6::uuid END,"
                "done_at=CASE WHEN NOT $5 THEN NULL WHEN state='DONE' THEN done_at ELSE now() END,"
                "confirmed_by=CASE WHEN NOT $7 THEN NULL WHEN confirmed_at IS NOT NULL THEN confirmed_by ELSE $6::uuid END,"
                "confirmed_at=CASE WHEN NOT $7 THEN NULL WHEN confirmed_at IS NOT NULL THEN confirmed_at ELSE now() END,updated_at=now() WHERE step_id=$1",
                step, json.dumps(body.answers, ensure_ascii=False), body.note, body.state, done, user, confirmed)
            return row["work_order_id"]
        return await run(project, request, response, action)

    @router.post(PROJECTS + "/{project}/build/steps/{step}/files")
    async def add_file(project: UUID, step: UUID, request: Request, response: Response, name: str = Query(min_length=1, max_length=120), signed_copy: bool = Query(False, alias="signed"),
                       takenAt: datetime | None = None, longitude: Annotated[Decimal, Query(ge=-180, le=180)] | None = None, latitude: Annotated[Decimal, Query(ge=-90, le=90)] | None = None):
        """The body is the file itself; its kind is told by Content-Type."""
        user = await signed(request, response)
        mime = request.headers.get("content-type", "").split(";")[0].strip().lower()
        if mime not in KINDS:
            refuse(415, "BUILD_FILE_KIND")
        if (longitude is None) != (latitude is None) or takenAt is not None and takenAt.tzinfo is None:
            refuse(422, "BUILD_FILE_PLACE")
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
            await role_in(connection, user, project, lock=True)
            row = await step_of(connection, project, step)
            if row["confirmed_at"] is not None:
                refuse(409, "BUILD_STEP_CONFIRMED")
            room = await room_for(connection, (await room_of(connection, project))["payer"], len(data), place, sha256)
            return row, room["keepDays"], await connection.fetchval("SELECT clock_timestamp()")
        # First whether it may be kept, then the content, then the entry: an entry never lacks its content,
        # and nobody waits for the lock while a file travels to the bucket.
        _, _, asked = await with_connection(url, allowed)
        try:
            await storage.keep(place, sha256, data)
        except storage.ContentError:
            refuse(503, "BUILD_FILE_NOT_KEPT")

        async def work(connection):
            row, days, _ = await allowed(connection)
            # The same content of an older entry was cleared while this one was on its way: put it back, under the lock.
            if await connection.fetchval("SELECT EXISTS(SELECT 1 FROM public.kept_file WHERE place=$1 AND sha256=$2 AND content_gone_at>=$3)", place, sha256, asked):
                try:
                    await storage.keep(place, sha256, data)
                except storage.ContentError:
                    refuse(503, "BUILD_FILE_NOT_KEPT")
            kind = "SIGNED" if signed_copy else KINDS[mime]
            await connection.execute("INSERT INTO public.build_file(step_id,kind,name,mime,bytes,sha256,place,taken_at,longitude,latitude,uploaded_by,keep_until) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now()+make_interval(days=>$12))",
                                     step, kind, name.strip() or "file", mime, len(data), sha256, place, takenAt, longitude, latitude, user, days)
            if row["state"] == "TODO":
                await connection.execute("UPDATE public.build_step SET state='DOING',updated_at=now() WHERE step_id=$1", step)
            return await record(connection, user, project, row["work_order_id"])
        return await with_connection(url, work)

    @router.get(PROJECTS + "/{project}/build/files/{file}")
    async def read_file(project: UUID, file: UUID, request: Request, response: Response):
        user = await signed(request, response)

        async def work(connection):
            await role_in(connection, user, project)
            return await connection.fetchrow("SELECT f.place,f.sha256,f.mime,f.name,f.content_gone_at FROM public.build_file f JOIN public.build_step s USING(step_id) WHERE f.file_id=$1 AND s.project_id=$2", file, project)
        row = await with_connection(url, work)
        if row is None:
            refuse(404, "BUILD_FILE_UNKNOWN")
        if row["content_gone_at"] is not None:
            refuse(410, "BUILD_FILE_NOT_ON_SERVER")
        try:
            data = await storage.fetch(row["place"], row["sha256"])
        except storage.ContentError:
            refuse(503, "BUILD_FILE_UNREADABLE")
        return Response(data, media_type=row["mime"], headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff",
                        "Content-Disposition": f"{'inline' if row['mime'].startswith('image/') else 'attachment'}; filename*=UTF-8''{quote(row['name'])}"})

    @router.delete(PROJECTS + "/{project}/build/files/{file}")
    async def void_file(project: UUID, file: UUID, request: Request, response: Response):
        """Marks a file as void. Whoever sent it may do so, and who answers for the project; it stays in the record."""
        async def action(connection, user):
            role = await role_in(connection, user, project, write=True)
            row = await connection.fetchrow("SELECT f.uploaded_by,f.void_at,s.confirmed_at,s.work_order_id FROM public.build_file f JOIN public.build_step s USING(step_id) WHERE f.file_id=$1 AND s.project_id=$2 FOR UPDATE OF f",
                                            file, project)
            if row is None:
                refuse(404, "BUILD_FILE_UNKNOWN")
            if role != "ANSWERS" and row["uploaded_by"] != user:
                refuse(403, "BUILD_NOT_ALLOWED")
            if row["confirmed_at"] is not None:
                refuse(409, "BUILD_STEP_CONFIRMED")
            if row["void_at"] is None:
                await connection.execute("UPDATE public.build_file SET void_at=now(),void_by=$2 WHERE file_id=$1", file, user)
            return row["work_order_id"]
        return await run(project, request, response, action)

    # Work orders. Everybody in the project may write one down; who wrote it and who answers for the project change it later.
    async def orders(connection, user: UUID, project: UUID) -> dict:
        role = await role_in(connection, user, project)
        rows = await connection.fetch(ORDERS + "WHERE o.project_id=$1" + ORDERS_BY + f"ORDER BY bool_and(s.state='DONE'),o.planned_on NULLS LAST,o.created_at DESC LIMIT {MOST_ORDERS}", project)
        retired = await retired_in(connection, project)
        return {"retired": retired, "orders": [{**order_view(row, user, role), **({"canChange": False} if retired else {})} for row in rows],
                "people": [{"id": str(row["user_id"]), "name": row["display_name"], "me": row["user_id"] == user} for row in await people_of(connection, project)]}

    async def people_of(connection, project: UUID):
        return await connection.fetch("SELECT u.user_id,u.display_name FROM public.team_person u JOIN public.platform_project p ON p.project_id=$1 "
                                      "WHERE u.user_id=p.owner_user_id OR EXISTS(SELECT 1 FROM public.team_member m WHERE m.team_id=p.team_id AND m.user_id=u.user_id) ORDER BY u.display_name,u.user_id", project)

    async def on_orders(project: UUID, request: Request, response: Response, action=None):
        user = await signed(request, response)

        async def work(connection):
            if action:
                await action(connection, user)
            return await orders(connection, user, project)
        return await with_connection(url, work)

    @router.get(PROJECTS + "/{project}/orders")
    async def read_orders(project: UUID, request: Request, response: Response):
        return await on_orders(project, request, response)

    @router.get(PROJECTS + "/{project}/orders/{order}")
    async def read_order(project: UUID, order: UUID, request: Request, response: Response):
        async def action(connection, user):
            return order
        return await run(project, request, response, action)

    @router.post(PROJECTS + "/{project}/orders")
    async def add_order(project: UUID, body: NewOrder, request: Request, response: Response):
        """Copies the steps of a template into the order. The first order opens the running stage."""
        async def action(connection, user):
            await role_in(connection, user, project, lock=True)
            if await connection.fetchval("SELECT count(*) FROM public.work_order WHERE project_id=$1", project) >= MOST_ORDERS:
                refuse(409, "BUILD_ORDER_TOO_MANY")
            await in_project(connection, project, body.assignedTo)
            order = await connection.fetchval("INSERT INTO public.work_order(project_id,kind,title,planned_on,assigned_to,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING work_order_id",
                                              project, body.kind, body.title, body.plannedOn, body.assignedTo, user)
            await copy_steps(connection, user, project, body.templateId, "ORDER", order)
            await open_stage(connection, user, project, "RUN")
        return await on_orders(project, request, response, action)

    async def in_project(connection, project: UUID, person: UUID | None):
        if person is not None and person not in {row["user_id"] for row in await people_of(connection, project)}:
            refuse(409, "BUILD_ORDER_PERSON")

    @router.put(PROJECTS + "/{project}/orders/{order}")
    async def save_order(project: UUID, order: UUID, body: OrderBody, request: Request, response: Response):
        async def action(connection, user):
            role = await role_in(connection, user, project, lock=True)
            row = await connection.fetchrow("SELECT * FROM public.work_order WHERE project_id=$1 AND work_order_id=$2 FOR UPDATE", project, order)
            if row is None:
                refuse(404, "BUILD_ORDER_UNKNOWN")
            if role != "ANSWERS" and row["created_by"] != user:
                refuse(403, "BUILD_NOT_ALLOWED")
            if not await connection.fetchval("SELECT EXISTS(SELECT 1 FROM public.build_step WHERE work_order_id=$1 AND confirmed_at IS NULL)", order):
                refuse(409, "BUILD_ORDER_CONFIRMED")
            if body.assignedTo != row["assigned_to"]:   # Whoever has it may have left the team since; that is no reason to refuse a new title.
                await in_project(connection, project, body.assignedTo)
            await connection.execute("UPDATE public.work_order SET kind=$2,title=$3,planned_on=$4,assigned_to=$5,updated_at=now() WHERE work_order_id=$1", order, body.kind, body.title, body.plannedOn, body.assignedTo)
        return await on_orders(project, request, response, action)

    return router


class MiniTicket(Strict):
    """The one-time code of WeChat."""
    code: Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,256}$")]


def create_build_mini_router(url: str, owner_of) -> APIRouter:
    """The record for the worker on the site: the own projects, writing down a step, and its photos.
    `owner_of(request, code)` gives the account of whoever holds the phone, or refuses. WeChat gives a code for one request only and
    limits how often, so the first request changes it for a ticket that serves the next minutes. It lives in this process: after a
    restart the program asks for another."""
    router, tickets, seconds = APIRouter(), {}, 900

    @router.post(MINI)
    async def ticket(body: MiniTicket, request: Request, response: Response):
        user = await owner_of(request, body.code)
        now = time.monotonic()
        for key in [key for key, (until, _) in tickets.items() if until <= now]:
            del tickets[key]
        while len(tickets) >= 4096:
            del tickets[next(iter(tickets))]
        value = secrets.token_urlsafe(32)
        tickets[value] = now + seconds, UUID(str(user))
        response.headers["Cache-Control"] = "no-store"
        return {"ticket": value}

    async def holder(request: Request):
        until, user = tickets.get(request.headers.get("x-mini-ticket", ""), (0, None))
        return user if until > time.monotonic() else None

    @router.get(MINI)
    async def projects(request: Request, response: Response):
        """The projects of this person that are being built, and the work orders in their projects that are not done; those given to them come first."""
        user = await holder(request)
        if user is None:
            refuse(401, "ACCOUNT_SIGN_IN_REQUIRED")
        response.headers["Cache-Control"] = "no-store"

        async def work(connection):
            own = "NOT p.sample AND p.retired_on IS NULL AND (p.owner_user_id=$1 OR p.team_id=(SELECT team_id FROM public.team_member WHERE user_id=$1))"
            return await connection.fetch(PROJECTS_BUILT.format(own), user), await connection.fetch(
                ORDERS + "WHERE " + own + ORDERS_BY + "HAVING NOT bool_and(s.state='DONE') ORDER BY o.assigned_to IS NOT DISTINCT FROM $1 DESC,o.planned_on NULLS LAST,o.created_at DESC LIMIT 200", user)
        rows, orders = await with_connection(url, work)
        return {"projects": [{"id": str(row["project_id"]), "code": row["project_code"], "name": row["name"], "place": row["place"], "steps": row["steps"], "done": row["done"]} for row in rows],
                "orders": [{**order_view(row, user, "WRITES"), "project": str(row["project_id"]), "projectName": row["project_name"], "onlyStep": row["only_step"]} for row in orders]}

    # The same rules as in the other programs: these are the same functions, at an address of their own.
    for route in create_build_router(url, None, owner=holder).routes:
        if route.name in ("read", "read_order", "save_step", "add_file", "read_file", "void_file"):
            router.add_api_route(MINI + route.path.removeprefix(PROJECTS), route.endpoint, methods=list(route.methods), name="mini_" + route.name)
    return router


def create_build_admin_router(url: str) -> APIRouter:
    """The templates of the platform."""
    router = APIRouter(prefix=ADMIN)

    async def listing(connection) -> dict:
        return {"templates": [template_view(row) for row in await connection.fetch("SELECT * FROM public.build_template WHERE team_id IS NULL ORDER BY use,kind,name")]}

    async def run(request: Request, response: Response, action=None):
        person = person_of(request)
        response.headers["Cache-Control"] = "no-store"

        async def work(connection):
            if action:
                await action(connection, person)
            return await listing(connection)
        return await with_connection(url, work)

    @router.get("")
    async def read(request: Request, response: Response):
        return await run(request, response)

    @router.post("")
    async def add(body: TemplateBody, request: Request, response: Response):
        async def action(connection, person):
            if await connection.fetchval("SELECT 1 FROM public.build_template WHERE team_id IS NULL AND name=$1", body.name):
                refuse(409, "BUILD_TEMPLATE_NAME_TAKEN")
            await connection.execute("INSERT INTO public.build_template(use,kind,name,steps,updated_by) VALUES($1,$2,$3,$4::jsonb,$5)", body.use, body.kind, body.name,
                                     json.dumps([step.model_dump() for step in body.steps], ensure_ascii=False), person.name)
        return await run(request, response, action)

    @router.put("/{template}")
    async def save(template: UUID, body: TemplateBody, request: Request, response: Response):
        async def action(connection, person):
            if await connection.fetchval("SELECT 1 FROM public.build_template WHERE team_id IS NULL AND name=$1 AND template_id<>$2", body.name, template):
                refuse(409, "BUILD_TEMPLATE_NAME_TAKEN")
            if await connection.fetchval("UPDATE public.build_template SET kind=$2,name=$3,steps=$4::jsonb,updated_at=now(),updated_by=$5,use=$6 WHERE template_id=$1 AND team_id IS NULL RETURNING 1",
                                         template, body.kind, body.name, json.dumps([step.model_dump() for step in body.steps], ensure_ascii=False), person.name, body.use) is None:
                refuse(404, "BUILD_TEMPLATE_UNKNOWN")
        return await run(request, response, action)

    @router.delete("/{template}")
    async def drop(template: UUID, request: Request, response: Response):
        async def action(connection, person):
            await connection.execute("DELETE FROM public.build_template WHERE template_id=$1 AND team_id IS NULL", template)
        return await run(request, response, action)

    return router
