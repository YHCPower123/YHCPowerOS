from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import Field, StrictInt

from ..calculation_rules.models import CalculationRuleError
from ..identity_oem.account_service import AccountError
from .models import CLIENTS, MODULES, TIERS, Strict


class ProjectLimit(Strict):
    projects: Annotated[StrictInt, Field(ge=0, le=10000)] | None


def signed_in(accounts, web=None):
    async def owner(request: Request) -> UUID | None:
        """The signed-in user, or None for a visitor. A session that has ended is reported, not treated as a visitor."""
        if request.headers.get("authorization") is not None:
            try:
                return UUID((await accounts.authenticate(request))["userId"])
            except AccountError as error:
                raise HTTPException(error.status, error.code) from None
        if web is None or web.read_cookie(request, "__Host-yhcpower-web") is None:
            return None
        try:
            return UUID((await web.current_user(request))["userId"])
        except HTTPException as error:
            if error.status_code == 401:
                return None
            raise
    return owner


def create_account_access_router(service, accounts, access_gate, web=None, usage=None):
    router = APIRouter()
    owner = signed_in(accounts, web)

    @router.get("/api/v2/account/access")
    async def current(request: Request, response: Response, client: Literal["desktop", "web"] = Query(...)):
        response.headers["Cache-Control"] = "private, no-store"
        try:
            return await service.current(await owner(request), client)
        except CalculationRuleError as error:
            raise HTTPException(error.status, error.code) from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "ACCOUNT_ACCESS_UNAVAILABLE") from None

    @router.get("/api/v2/admin/account-access/modules")
    async def modules(request: Request):
        await access_gate.require_platform_administrator(request)
        return {"tiers": [{"key": key, "title": title} for key, title in TIERS.items()],
                "clients": [{"key": key, "title": title} for key, title in CLIENTS.items()],
                "modules": [{"key": item.key, "title": item.title, "group": item.group,
                             "signIn": list(item.sign_in), "displayOnWeb": item.display_on_web} for item in MODULES]}

    async def stored(action):
        if usage is None:
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE")
        try:
            return await action
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None

    @router.get("/api/v2/admin/cloud-projects")
    async def projects(request: Request, search: str = Query("", max_length=80), page: int = Query(1, ge=1, le=100000)):
        await access_gate.require_platform_administrator(request)
        return await stored(usage and usage.list(search.strip(), page))

    @router.put("/api/v2/admin/cloud-projects/{user}/limit")
    async def limit(request: Request, user: UUID, body: ProjectLimit):
        await access_gate.require_platform_administrator(request)
        if not await stored(usage and usage.set_limit(user, body.projects)):
            raise HTTPException(404, "ACCOUNT_NOT_FOUND")
        return {"projects": body.projects}

    return router
