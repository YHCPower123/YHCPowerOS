"""The projects of a user and of the user's team, each with the stages of its life.

A project begins at any stage (planning, building, running, asset); earlier and later stages are opened afterwards.
A stage that is opened after a later one exists is marked as added afterwards. The place of a project is kept once,
here; the map and the project hall read it. The record is the one of the electricity ledger (platform_project)."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import json
import logging
from typing import Annotated, Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..account_access.routes import signed_in
from ..database import connect
from ..teams.routes import digest, new_code

LOG = logging.getLogger(__name__)
PATH = "/api/v2/account/projects"
STAGES = ("PLAN", "BUILD", "RUN", "ASSET")   # In the order of a project's life.
TRANSFER_DAYS = 7
MOST = 500                                    # Own projects of one account.
Stage = Literal["PLAN", "BUILD", "RUN", "ASSET"]
Kind = Literal["CI", "GROUND", "WIND", "STORAGE", "CHARGING", "HOUSEHOLD", "MIXED"]
Amount = Annotated[Decimal, Field(ge=0, le=Decimal("99999999999"), max_digits=14, decimal_places=3)]


class ProjectBody(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: Annotated[str, Field(min_length=1, max_length=60)]
    kind: Kind
    place: Annotated[str, Field(max_length=80)] = ""
    regionCode: Annotated[str, Field(pattern=r"^[0-9]{6,12}$")] | None = None
    longitude: Annotated[Decimal, Field(ge=-180, le=180, max_digits=9, decimal_places=6)] | None = None
    latitude: Annotated[Decimal, Field(ge=-90, le=90, max_digits=8, decimal_places=6)] | None = None
    pvKw: Amount = Decimal(0)
    windKw: Amount = Decimal(0)
    storageKwh: Amount = Decimal(0)
    shared: bool = False   # With the own team.

    @model_validator(mode="after")
    def spot(self):
        if (self.longitude is None) != (self.latitude is None):
            raise ValueError("PROJECT_SPOT")
        return self


class NewProject(ProjectBody):
    stage: Stage


class StageBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stage: Stage


class RetiredBody(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    retiredOn: date
    reason: Annotated[str, Field(max_length=200)] = ""


class CodeBody(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    code: Annotated[str, Field(min_length=8, max_length=20)]


def is_late(stage: str, existing: list[str]) -> bool:
    """Opened after a later stage of the project already existed."""
    return any(STAGES.index(other) > STAGES.index(stage) for other in existing)


def refuse(status: int, reason: str):
    raise HTTPException(status, reason, headers={"Cache-Control": "no-store"})


async def with_connection(url: str, action):
    connection = None
    try:
        connection = await connect(url, timeout=5, command_timeout=30)
        async with connection.transaction():
            return await action(connection)
    except (asyncpg.PostgresError, OSError, TimeoutError) as error:
        LOG.warning("project storage: %s", type(error).__name__)
        raise HTTPException(503, "PROJECT_UNAVAILABLE", headers={"Cache-Control": "no-store"}) from None
    finally:
        if connection is not None:
            await connection.close()


def number(value) -> float | None:
    return None if value is None else float(value)


async def listing(connection, user: UUID) -> dict:
    team = await connection.fetchrow("SELECT t.team_id,t.name,m.role FROM public.team_member m JOIN public.team t USING(team_id) WHERE m.user_id=$1", user)
    rows = await connection.fetch(
        "SELECT p.*,coalesce((SELECT jsonb_agg(jsonb_build_object('stage',s.stage,'openedAt',s.opened_at,'late',s.late) ORDER BY array_position($3::text[],s.stage)) "
        "FROM public.project_stage s WHERE s.project_id=p.project_id),'[]')::text AS stages,"
        "(SELECT count(DISTINCT s.work_order_id) FROM public.build_step s WHERE s.project_id=p.project_id AND s.work_order_id IS NOT NULL AND s.state<>'DONE') AS open_orders,"
        "(SELECT t.expires_at FROM public.project_transfer t WHERE t.project_id=p.project_id AND t.accepted_at IS NULL AND t.from_user=p.owner_user_id AND t.expires_at>now()) AS transfer_until FROM public.platform_project p "
        "WHERE NOT p.sample AND (p.owner_user_id=$1 OR p.team_id=$2) ORDER BY p.created_at DESC,p.project_id LIMIT 1000", user, team["team_id"] if team else None, list(STAGES))
    from ..upkeep.routes import dues
    due = await dues(connection, [row["project_id"] for row in rows])
    given = await connection.fetch("SELECT * FROM public.project_transfer_log WHERE from_user=$1 OR to_user=$1 ORDER BY accepted_at DESC LIMIT 200", user)
    return {"transfers": [{"id": str(row["transfer_id"]), "project": row["project_name"], "code": row["project_code"], "from": row["from_name"] or "", "to": row["to_name"] or "", "given": row["from_user"] == user,
                           "at": row["accepted_at"].isoformat()} for row in given],
            "dues": due, "team": {"id": str(team["team_id"]), "name": team["name"]} if team else None, "stages": list(STAGES),
            "projects": [{"id": str(row["project_id"]), "code": row["project_code"], "name": row["name"], "kind": row["kind"], "place": row["place"], "regionCode": row["region_code"],
                          "longitude": number(row["longitude"]), "latitude": number(row["latitude"]), "pvKw": float(row["pv_kw"]), "windKw": float(row["wind_kw"]),
                          "storageKwh": float(row["storage_kwh"]), "shared": row["team_id"] is not None, "mine": row["owner_user_id"] == user,
                          "retiredOn": row["retired_on"].isoformat() if row["retired_on"] else None, "retiredReason": row["retired_reason"],
                          "transferUntil": row["transfer_until"].isoformat() if row["transfer_until"] and row["owner_user_id"] == user else None,
                          "canChange": row["retired_on"] is None and (row["owner_user_id"] == user or team is not None and row["team_id"] == team["team_id"] and team["role"] in ("OWNER", "ADMIN")),
                          "stages": json.loads(row["stages"]), "openOrders": row["open_orders"], "createdAt": row["created_at"].isoformat()} for row in rows]}


def create_project_router(url: str, accounts, web=None) -> APIRouter:
    router, owner = APIRouter(), signed_in(accounts, web)

    async def run(request: Request, response: Response, action=None):
        user = await owner(request)
        if user is None:
            refuse(401, "ACCOUNT_SIGN_IN_REQUIRED")
        response.headers["Cache-Control"] = "private, no-store"

        async def work(connection):
            more = await action(connection, user) if action else None
            return {**await listing(connection, user), **(more or {})}
        return await with_connection(url, work)

    async def own_team(connection, user: UUID, shared: bool) -> UUID | None:
        if not shared:
            return None
        # Held until the project is stored: whoever leaves meanwhile waits, and then hands this project over too (teams/routes.py).
        team = await connection.fetchval("SELECT team_id FROM public.team_member WHERE user_id=$1 FOR SHARE", user)
        if team is None:
            refuse(409, "PROJECT_NO_TEAM")
        return team

    async def changeable(connection, user: UUID, project: UUID):
        """The project, for its owner or for who manages the team it is shared with."""
        row = await connection.fetchrow("SELECT p.* FROM public.platform_project p WHERE p.project_id=$1 AND NOT p.sample AND (p.owner_user_id=$2 OR EXISTS(SELECT 1 FROM public.team_member m "
                                        "WHERE m.user_id=$2 AND m.team_id=p.team_id AND m.role IN ('OWNER','ADMIN'))) FOR UPDATE OF p", project, user)
        if row is None:
            refuse(404, "PROJECT_UNKNOWN")
        if row["retired_on"]:
            refuse(409, "PROJECT_RETIRED")
        return row

    async def owned(connection, user: UUID, project: UUID):
        """Giving a project away, and taking it out of service, is for its owner alone."""
        row = await connection.fetchrow("SELECT * FROM public.platform_project WHERE project_id=$1 AND NOT sample AND owner_user_id=$2 FOR UPDATE", project, user)
        if row is None:
            refuse(404, "PROJECT_UNKNOWN")
        return row

    async def not_in_hall(connection, project: UUID):
        if await connection.fetchval("SELECT 1 FROM public.hall_listing WHERE project_id=$1 AND state NOT IN ('DRAFT','ENDED','WITHDRAWN')", project):
            refuse(409, "PROJECT_IN_HALL")

    async def offered(connection, user: UUID, code: str):
        """The project behind a code, held until the end of the call. An offer ends when its project got another owner in the meantime."""
        found = await connection.fetchval("SELECT project_id FROM public.project_transfer WHERE code_sha256=$1", digest(code))
        row = await connection.fetchrow("SELECT * FROM public.platform_project WHERE project_id=$1 AND retired_on IS NULL FOR UPDATE", found) if found else None
        offer = await connection.fetchval("SELECT transfer_id FROM public.project_transfer WHERE code_sha256=$1 AND accepted_at IS NULL AND expires_at>now() AND from_user=$2", digest(code), row["owner_user_id"]) if row else None
        if offer is None:
            refuse(404, "PROJECT_TRANSFER_UNKNOWN")
        if row["owner_user_id"] == user:
            refuse(409, "PROJECT_TRANSFER_SELF")
        return row, offer

    @router.get(PATH)
    async def read(request: Request, response: Response):
        return await run(request, response)

    @router.post(PATH)
    async def create(body: NewProject, request: Request, response: Response):
        async def action(connection, user):
            await connection.execute("SELECT pg_advisory_xact_lock(191,hashtext($1))", str(user))
            if await connection.fetchval("SELECT count(*) FROM public.platform_project WHERE owner_user_id=$1", user) >= MOST:
                refuse(409, "PROJECT_TOO_MANY")
            team, placed = await own_team(connection, user, body.shared), body.longitude is not None
            code = f"YP{await connection.fetchval('SELECT nextval($1::regclass)', 'public.platform_project_number'):08d}"
            project = await connection.fetchval(
                "INSERT INTO public.platform_project(project_code,name,kind,place,pv_kw,wind_kw,storage_kwh,owner_user_id,team_id,region_code,longitude,latitude,placed_by,placed_at) "
                "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,CASE WHEN $13::uuid IS NULL THEN NULL ELSE now() END) RETURNING project_id",
                code, body.name, body.kind, body.place, body.pvKw, body.windKw, body.storageKwh, user, team, body.regionCode, body.longitude, body.latitude, user if placed else None)
            await connection.execute("INSERT INTO public.project_stage(project_id,stage,opened_by) VALUES($1,$2,$3)", project, body.stage, user)
        return await run(request, response, action)

    @router.put(PATH + "/{project}")
    async def change(project: UUID, body: ProjectBody, request: Request, response: Response):
        async def action(connection, user):
            # First the membership, then the project: leaving a team takes them in the same order.
            mine = await own_team(connection, user, body.shared)
            row = await changeable(connection, user, project)
            # Sharing with the team, and taking it back, is the owner's own decision.
            team = mine if row["owner_user_id"] == user else row["team_id"]
            moved = (body.longitude, body.latitude) != (row["longitude"], row["latitude"])
            await connection.execute(
                "UPDATE public.platform_project SET name=$2,kind=$3,place=$4,pv_kw=$5,wind_kw=$6,storage_kwh=$7,team_id=$8,region_code=$9,longitude=$10,latitude=$11,"
                "placed_by=CASE WHEN $12 THEN $13::uuid ELSE placed_by END,placed_at=CASE WHEN $12 THEN now() ELSE placed_at END,updated_at=now() WHERE project_id=$1",
                project, body.name, body.kind, body.place, body.pvKw, body.windKw, body.storageKwh, team, body.regionCode, body.longitude, body.latitude,
                moved, user if body.longitude is not None else None)
        return await run(request, response, action)

    @router.post(PATH + "/{project}/stages")
    async def open_stage(project: UUID, body: StageBody, request: Request, response: Response):
        async def action(connection, user):
            await changeable(connection, user, project)
            existing = [row["stage"] for row in await connection.fetch("SELECT stage FROM public.project_stage WHERE project_id=$1", project)]
            if body.stage in existing:
                refuse(409, "PROJECT_STAGE_OPEN")
            await connection.execute("INSERT INTO public.project_stage(project_id,stage,opened_by,late) VALUES($1,$2,$3,$4)", project, body.stage, user, is_late(body.stage, existing))
        return await run(request, response, action)

    @router.put(PATH + "/{project}/retired")
    async def retire(project: UUID, body: RetiredBody, request: Request, response: Response):
        """Out of service: read only from now on. Nothing is deleted, and an open offer ends."""
        async def action(connection, user):
            await owned(connection, user, project)
            await not_in_hall(connection, project)
            await connection.execute("UPDATE public.platform_project SET retired_on=$2,retired_reason=$3,updated_at=now() WHERE project_id=$1", project, body.retiredOn, body.reason)
            await connection.execute("DELETE FROM public.project_transfer WHERE project_id=$1 AND accepted_at IS NULL", project)
        return await run(request, response, action)

    @router.delete(PATH + "/{project}/retired")
    async def reopen(project: UUID, request: Request, response: Response):
        async def action(connection, user):
            await owned(connection, user, project)
            await connection.execute("UPDATE public.platform_project SET retired_on=NULL,retired_reason='',updated_at=now() WHERE project_id=$1", project)
        return await run(request, response, action)

    @router.post(PATH + "/{project}/transfer")
    async def offer(project: UUID, request: Request, response: Response):
        """A code for whoever shall have the project. It is shown this once; only its fingerprint is kept. A new one ends the one before."""
        async def action(connection, user):
            if (await owned(connection, user, project))["retired_on"]:
                refuse(409, "PROJECT_RETIRED")
            await not_in_hall(connection, project)
            code, until = new_code(), datetime.now(timezone.utc) + timedelta(days=TRANSFER_DAYS)
            await connection.execute("DELETE FROM public.project_transfer WHERE project_id=$1 AND accepted_at IS NULL", project)
            await connection.execute("INSERT INTO public.project_transfer(project_id,code_sha256,from_user,expires_at) VALUES($1,$2,$3,$4)", project, digest(code), user, until)
            return {"offer": {"project": str(project), "code": code}}
        return await run(request, response, action)

    @router.delete(PATH + "/{project}/transfer")
    async def withdraw(project: UUID, request: Request, response: Response):
        async def action(connection, user):
            await owned(connection, user, project)
            await connection.execute("DELETE FROM public.project_transfer WHERE project_id=$1 AND accepted_at IS NULL", project)
        return await run(request, response, action)

    @router.post(PATH + "/transfer/look")
    async def look(body: CodeBody, request: Request, response: Response):
        """What would be received, before saying yes."""
        async def action(connection, user):
            row, _ = await offered(connection, user, body.code)
            return {"found": {"name": row["name"], "place": row["place"], "kind": row["kind"]}}
        return await run(request, response, action)

    @router.post(PATH + "/transfer/accept")
    async def accept(body: CodeBody, request: Request, response: Response):
        """The project with all its records gets another owner and leaves the team it was shared with. From now on its files count in the room of the new owner."""
        async def action(connection, user):
            await connection.execute("SELECT pg_advisory_xact_lock(191,hashtext($1))", str(user))
            if await connection.fetchval("SELECT count(*) FROM public.platform_project WHERE owner_user_id=$1", user) >= MOST:
                refuse(409, "PROJECT_TOO_MANY")
            row, transfer = await offered(connection, user, body.code)
            await not_in_hall(connection, row["project_id"])
            # The lock of the uploads (build_records/routes.py): nobody fills the room meanwhile.
            await connection.execute("SELECT pg_advisory_xact_lock(192)")
            size = await connection.fetchval("SELECT coalesce(sum(f.bytes),0) FROM public.build_file f JOIN public.build_step s USING(step_id) WHERE s.project_id=$1 AND f.content_gone_at IS NULL", row["project_id"])
            terms = json.loads(await connection.fetchval("SELECT public.build_space_terms($1)::text", user))
            if size and await connection.fetchval("SELECT public.build_space_used($1)", user) + size > terms["mostBytes"]:
                refuse(409, "PROJECT_TRANSFER_NO_ROOM")
            await connection.execute("UPDATE public.platform_project SET owner_user_id=$2,team_id=NULL,updated_at=now() WHERE project_id=$1", row["project_id"], user)
            await connection.execute("UPDATE public.project_transfer SET to_user=$2,project_name=$3,accepted_at=now() WHERE transfer_id=$1", transfer, user, row["name"])
            if terms["keepDays"] is None:   # Paid room keeps for good what is still there, as at the moment of paying.
                await connection.execute("SELECT public.build_file_keep($1)", user)
        return await run(request, response, action)

    return router
