"""Each user's own enterprises, parks and accounting settings for energy management.

Equipment, its network addresses and readings are never sent here; they stay on the user's computer.
"""
from __future__ import annotations

import json
from typing import Annotated, Any

import asyncpg
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

from .admin_staff.routes import person_of
from .database import connect as pooled_connect
from .identity_oem.account_service import AccountError

PATH = "/api/v2/account/energy-workspace"
ADMIN_PATH = "/api/v2/admin/energy-workspaces"
MAX_BYTES = 512 * 1024
PAGE_SIZE = 20

Identity = Annotated[str, StringConstraints(min_length=1, max_length=200)]
Name = Annotated[str, StringConstraints(min_length=1, max_length=48)]


class Company(BaseModel):
    """Calculation settings of an enterprise belong to the desktop and are kept as they are."""
    model_config = ConfigDict(extra="allow")
    id: Identity
    name: Name
    source: Annotated[str, StringConstraints(max_length=200)]


class Park(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: Identity
    name: Name
    members: Annotated[list[Identity], Field(max_length=1000)]


class Content(BaseModel):
    model_config = ConfigDict(extra="forbid")
    companies: Annotated[list[Company], Field(max_length=1000)]
    parks: Annotated[list[Park], Field(max_length=1000)]
    removed: Annotated[list[Identity], Field(max_length=1000)]
    examples: Annotated[list[Company], Field(max_length=20)] = []


class Save(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expectedRevision: int = Field(strict=True, ge=0, le=2_147_483_646)
    content: Content


class WorkspaceError(Exception):
    def __init__(self, code: str, status: int):
        super().__init__(code)
        self.code, self.status = code, status


def decoded(value: Any):
    return json.loads(value) if isinstance(value, str) else value


class PostgresEnergyWorkspaceRepository:
    def __init__(self, database_url: str):
        self.database_url = database_url

    async def _run(self, action):
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=10)
            return await action(connection)
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise WorkspaceError("ENERGY_WORKSPACE_UNAVAILABLE", 503) from None
        finally:
            if connection is not None:
                await connection.close()

    async def read(self, user_id: str):
        row = await self._run(lambda c: c.fetchrow(
            "SELECT revision,content FROM public.energy_workspace WHERE user_id=$1::uuid", user_id))
        return {"revision": row["revision"], "content": decoded(row["content"])} if row else {"revision": 0, "content": None}

    async def save(self, user_id: str, expected: int, content: dict):
        """Another computer may have saved in the meantime; the caller then reads again and merges."""
        value = json.dumps(content, ensure_ascii=False)
        sql = ("INSERT INTO public.energy_workspace(user_id,content) VALUES($1::uuid,$2::jsonb) "
               "ON CONFLICT(user_id) DO NOTHING RETURNING revision" if expected == 0 else
               "UPDATE public.energy_workspace SET revision=revision+1,content=$2::jsonb,updated_at=now() "
               "WHERE user_id=$1::uuid AND revision=$3 RETURNING revision")
        revision = await self._run(lambda c: c.fetchval(sql, user_id, value, *([] if expected == 0 else [expected])))
        if revision is None:
            raise WorkspaceError("ENERGY_WORKSPACE_CONFLICT", 409)
        return {"revision": revision, "content": content}

    async def summary(self, search: str, limit: int, offset: int):
        return decoded(await self._run(lambda c: c.fetchval(
            "SELECT public.admin_energy_workspaces($1,$2,$3)", search, limit, offset)))


async def read_body(request: Request) -> bytes:
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BYTES:
            raise HTTPException(413, "ENERGY_WORKSPACE_TOO_LARGE")
    return bytes(body)


def create_energy_workspace_router(accounts, repository):
    router = APIRouter()

    async def call(action, *args):
        try:
            return await action(*args)
        except (AccountError, WorkspaceError) as error:
            raise HTTPException(error.status, error.code) from None

    async def owner(request: Request, response: Response) -> str:
        """The account comes from the sign-in only, never from the request."""
        response.headers["Cache-Control"] = "no-store"
        if request.query_params:
            raise HTTPException(403, "DENIED_OWNER")
        return (await call(accounts.authenticate, request))["userId"]

    @router.get(PATH)
    async def read(request: Request, response: Response):
        return await call(repository.read, await owner(request, response))

    @router.put(PATH)
    async def save(request: Request, response: Response):
        user_id = await owner(request, response)
        try:
            body = Save.model_validate_json(await read_body(request))
        except ValidationError:
            raise HTTPException(422, "ENERGY_WORKSPACE_INVALID") from None
        return await call(repository.save, user_id, body.expectedRevision, body.content.model_dump(mode="json"))

    @router.get(ADMIN_PATH)
    async def summary(request: Request, response: Response, search: str = Query("", max_length=40),
                      limit: int = Query(PAGE_SIZE, ge=1, le=100), offset: int = Query(0, ge=0, le=10_000_000)):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"
        return await call(repository.summary, search.strip(), limit, offset)

    return router
