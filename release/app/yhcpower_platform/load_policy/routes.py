from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Request
from uuid import UUID

from .models import PolicyDraft, SaveRequest, ExpectedVersion, DeleteRequest, PreviewRequest, LoadPolicyError


def create_load_policy_router(service, access_gate):
    router = APIRouter()
    country_query = Query(..., alias="countryCode", pattern="^[A-Z]{2}$")

    async def authorized(request, country, operation):
        if (request.query_params.get("scopeType", "GLOBAL") != "GLOBAL"
                or "ownerOemId" in request.query_params):
            raise HTTPException(403, detail="DENIED_OWNER")
        return await access_gate.require(request, "LOAD_POLICY", operation, country)

    async def call(action, *args):
        try:
            return await action(*args)
        except LoadPolicyError as error:
            raise HTTPException(error.status, detail=error.code) from None

    @router.get("/api/v2/catalog/load-policy/current")
    async def current(request: Request, country: str = country_query, policyId: UUID | None = None):
        await authorized(request, country, "READ")
        return await call(service.current, country, str(policyId) if policyId else None)

    @router.get("/api/v2/catalog/load-policy/head")
    async def head(request: Request, country: str = country_query):
        await authorized(request,country,"READ")
        return await call(service.head,country)

    @router.get("/api/v2/catalog/load-policy/configurations")
    async def configurations(request: Request, country: str = country_query):
        await authorized(request, country, "READ")
        return await call(service.configurations, country)

    @router.get('/api/v2/catalog/load-policy/calendar-preset')
    async def calendar_preset(request: Request, country: str = country_query, year: int = Query(...,ge=1,le=9999)):
        await authorized(request,country,'READ')
        return await call(service.calendar_preset,country,year)

    @router.get('/api/v2/admin/load-policy/calendar-preset')
    async def admin_calendar_preset(request: Request, country: str = country_query, year: int = Query(...,ge=1,le=9999)):
        await authorized(request,country,'MAINTAIN')
        return await call(service.calendar_preset,country,year)

    @router.get("/api/v2/admin/load-policy/configurations")
    async def admin_configurations(request: Request, country: str = country_query):
        await authorized(request, country, "MAINTAIN")
        return await call(service.configurations, country, True)

    @router.get("/api/v2/admin/load-policy")
    async def admin_state(request: Request, country: str = country_query, policyId: UUID | None = None):
        await authorized(request, country, "MAINTAIN")
        return await call(service.admin_state, country, str(policyId) if policyId else None)

    @router.post("/api/v2/admin/load-policy/preview")
    async def preview(request: Request, body: PreviewRequest, country: str = country_query):
        await authorized(request,country,"MAINTAIN")
        return await call(service.preview,country,body.model_dump(mode="json"))

    async def write(request, country, body, action):
        context = await authorized(request, country, "MAINTAIN")
        return await call(action, country, body.model_dump(mode="json"), context["subject"]["user"]["userId"])

    @router.post("/api/v2/admin/load-policy")
    async def create(request: Request, body: PolicyDraft, country: str = country_query):
        return await write(request, country, body, service.create)

    @router.put("/api/v2/admin/load-policy/draft")
    async def save(request: Request, body: SaveRequest, country: str = country_query):
        return await write(request, country, body, service.save)

    @router.post("/api/v2/admin/load-policy/publish")
    async def publish(request: Request, body: ExpectedVersion, country: str = country_query):
        return await write(request, country, body, service.publish)

    @router.post("/api/v2/admin/load-policy/stop")
    async def stop(request: Request, body: ExpectedVersion, country: str = country_query):
        return await write(request, country, body, service.stop)

    @router.post("/api/v2/admin/load-policy/delete-preview")
    async def preview(request: Request, country: str = country_query, policyId: UUID | None = None):
        await authorized(request, country, "MAINTAIN")
        return await call(service.delete_preview, country, str(policyId) if policyId else None)

    @router.delete("/api/v2/admin/load-policy")
    async def delete(request: Request, body: DeleteRequest, country: str = country_query):
        return await write(request, country, body, service.delete)

    return router
