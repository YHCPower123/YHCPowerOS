"""Single accounts that see 项目大厅 while it is hidden from everybody else, for demonstrations.

The general rule stays with ACCOUNT_ACCESS; a grant here only lifts one account above it. Only the owner gives grants."""
from __future__ import annotations

from datetime import date
from typing import Annotated
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from ..admin_staff.routes import person_of
from ..database import connect

MODULE = "project-hall"
ADMIN = "/api/v2/admin/project-hall"
TODAY = "(now() AT TIME ZONE 'Asia/Shanghai')::date"


class Grant(BaseModel):
    model_config = ConfigDict(extra="forbid")
    until: date | None = None
    note: Annotated[str, Field(max_length=200)] = ""


class DemoAccounts:
    def __init__(self, database_url: str):
        self.database_url = database_url

    async def _run(self, method: str, *args):
        connection = await connect(self.database_url, timeout=5, command_timeout=10)
        try:
            return await getattr(connection, method)(*args)
        finally:
            await connection.close()

    async def modules(self, user: UUID) -> tuple[str, ...]:
        """What this account may use whatever the general rule says."""
        found = await self._run("fetchval", f"SELECT 1 FROM public.project_hall_grant WHERE user_id=$1 AND (until IS NULL OR until>={TODAY})", user)
        return (MODULE,) if found else ()

    async def list(self) -> dict:
        rows = await self._run("fetch", f"SELECT g.*,a.display_name,(g.until IS NOT NULL AND g.until<{TODAY}) AS ended FROM public.project_hall_grant g "
                                        "JOIN public.project_hall_grant_names() a USING(user_id) ORDER BY g.changed_at DESC")
        return {"grants": [{"userId": str(row["user_id"]), "name": row["display_name"], "until": row["until"].isoformat() if row["until"] else None,
                            "ended": row["ended"], "note": row["note"], "changedBy": row["changed_by"]} for row in rows]}

    async def give(self, user: UUID, grant: Grant, person) -> None:
        await self._run("execute", "INSERT INTO public.project_hall_grant(user_id,until,note,changed_by) VALUES($1,$2,$3,$4) ON CONFLICT(user_id) DO UPDATE SET "
                                   "until=excluded.until,note=excluded.note,changed_by=excluded.changed_by,changed_at=now()", user, grant.until, grant.note.strip(), person.name)

    async def take(self, user: UUID) -> None:
        await self._run("execute", "DELETE FROM public.project_hall_grant WHERE user_id=$1", user)


def create_project_hall_admin_router(store) -> APIRouter:
    router = APIRouter(prefix=ADMIN)

    def owner(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        person = person_of(request)
        if not person.owner:    # admin_staff/policy.py says so too
            raise HTTPException(403, "ADMIN_OWNER_REQUIRED")
        return person

    async def answer(action=None) -> dict:
        try:
            if action is not None:
                await action
            return await store.list()
        except asyncpg.ForeignKeyViolationError:
            raise HTTPException(404, {"code": "ACCOUNT_NOT_FOUND", "message": "没有找到这个账号，请重新查找。"}) from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, {"code": "PROJECT_HALL_UNAVAILABLE", "message": "暂时读取不到，请稍后重试。"}) from None

    @router.get("/grants")
    async def grants(request: Request, response: Response):
        owner(request, response)
        return await answer()

    @router.put("/grants/{user}")
    async def give(user: UUID, body: Grant, request: Request, response: Response):
        return await answer(store.give(user, body, owner(request, response)))

    @router.delete("/grants/{user}")
    async def take(user: UUID, request: Request, response: Response):
        owner(request, response)
        return await answer(store.take(user))

    return router
