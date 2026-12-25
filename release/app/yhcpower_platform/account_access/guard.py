"""The published rule at the places where the server itself does the work or hands out the calculation model."""
from __future__ import annotations

import logging
from uuid import UUID

import asyncpg
from fastapi import HTTPException
from fastapi.responses import JSONResponse

from ..calculation_rules.models import CalculationRuleError
from ..consumption_billing import metering_token
from ..identity_oem.account_service import AccountError
from .models import SIMULATIONS

log = logging.getLogger(__name__)
AI_CHAT = "/api/v2/ai/chat"
SITE_IMAGES = ("/api/v2/ai/site-recognize", "/api/v2/ai/site-render")
ENERGY = "/api/v2/account/energy-workspace"


def guarded(path: str, web: bool, method: str) -> tuple[str, ...]:
    if path == AI_CHAT:
        return ("ai-chat",)
    if path == ENERGY:
        # Reading one's own enterprises stays possible for somebody who may only look.
        return ("iot-operations",) if method == "PUT" else ()
    if web:
        return SIMULATIONS if path.startswith("/model/") else ()
    return ("rooftop-visual",) if path in SITE_IMAGES else ()


def install_account_access(app, service, accounts, web=None):
    async def owner(request, on_web):
        if on_web:
            return UUID((await web.current_user(request))["userId"])
        if request.url.path == ENERGY:
            return UUID((await accounts.authenticate(request))["userId"])
        token = metering_token(request)
        return UUID((await accounts.authenticate_token(token))["userId"]) if token else None

    @app.middleware("http")
    async def account_access_boundary(request, call_next):
        path = request.url.path
        if path in (AI_CHAT, ENERGY, *SITE_IMAGES) or path.startswith("/model/"):
            on_web = web is not None and (path.startswith("/model/") or web.is_catalog_request(request))
            try:
                modules = guarded(path, on_web, request.method)
                # Who is not signed in is refused by the route itself, with its own explanation.
                user = await owner(request, on_web) if modules else None
                if user is not None:
                    await service.require(user, modules, "web" if on_web else "desktop")
            except HTTPException as error:
                if error.detail == "ACCOUNT_ACCESS_REQUIRED":
                    return JSONResponse(status_code=403, content={"detail": error.detail})
            except AccountError:
                pass
            except (CalculationRuleError, asyncpg.PostgresError, OSError, TimeoutError) as error:
                log.warning("Account access could not be read: %s", type(error).__name__)
        return await call_next(request)
