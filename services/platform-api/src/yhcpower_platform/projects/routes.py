"""The projects of a user and of the user's team, each with the stages of its life.

A project begins at any stage (planning, building, running, asset); earlier and later stages are opened afterwards.
A stage that is opened after a later one exists is marked as added afterwards. The place of a project is kept once,
here; the map and the project hall read it. The record is the one of the electricity ledger (platform_project)."""
from __future__ import annotations

from decimal import Decimal
import logging
from typing import Annotated, Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..account_access.routes import signed_in
from ..database import connect

LOG = logging.getLogger(__name__)
PATH = "/api/v2/account/projects"
STAGES = ("PLAN", "BUILD", "RUN", "ASSET")   # In the order of a project's life.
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
        "FROM public.project_stage s WHERE s.project_id=p.project_id),'[]')::text AS stages FROM public.platform_project p "
        "WHERE NOT p.sample AND (p.owner_user_id=$1 OR p.team_id=$2) ORDER BY p.created_at DESC,p.project_id LIMIT 1000", user, team["team_id"] if team else None, list(STAGES))
    import json
    return {"team": {"id": str(team["team_id"]), "name": team["name"]} if team else None, "stages": list(STAGES),
            "projects": [{"id": str(row["project_id"]), "code": row["project_code"], "name": row["name"], "kind": row["kind"], "place": row["place"], "regionCode": row["region_code"],
                          "longitude": number(row["longitude"]), "latitude": number(row["latitude"]), "pvKw": float(row["pv_kw"]), "windKw": float(row["wind_kw"]),
                          "storageKwh": float(row["storage_kwh"]), "shared": row["team_id"] is not None, "mine": row["owner_user_id"] == user,
                          "canChange": row["owner_user_id"] == user or (team is not None and row["team_id"] == team["team_id"] and team["role"] in ("OWNER", "ADMIN")),
                          "stages": json.loads(row["stages"]), "createdAt": row["created_at"].isoformat()} for row in rows]}


def create_project_router(url: str, accounts, web=None) -> APIRouter:
    router, owner = APIRouter(), signed_in(accounts, web)

    async def run(request: Request, response: Response, action=None):
        user = await owner(request)
        if user is None:
            refuse(401, "ACCOUNT_SIGN_IN_REQUIRED")
        response.headers["Cache-Control"] = "private, no-store"

        async def work(connection):
            if action:
                await action(connection, user)
            return await listing(connection, user)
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
        return row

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

    return router
