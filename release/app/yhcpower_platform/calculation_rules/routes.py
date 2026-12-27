from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Request

from .models import CalculationRuleError, DiscardDraft, Publish, Restore, RuleKey, SaveDraft
from ..load_policy.models import LoadPolicyError


def create_calculation_rule_router(service, access_gate):
    router = APIRouter()
    country_query = Query(..., alias="countryCode", pattern="^[A-Z]{2}$")
    admin = "/api/v2/admin/calculation-rules/{key}"

    async def call(action, *args):
        try:
            return await action(*args)
        except (CalculationRuleError, LoadPolicyError) as error:
            raise HTTPException(error.status, detail=error.code) from None

    async def actor(request):
        context = await access_gate.require_platform_administrator(request)
        return context["subject"]["user"]["userId"]

    @router.get("/api/v2/catalog/calculation-rules/current")
    async def current(request: Request, country: str = country_query):
        await access_gate.require(request, "LOAD_POLICY", "READ", country)
        return await call(service.current, country)

    @router.get("/api/v2/catalog/device-templates")
    async def device_templates(request: Request, country: str = country_query):
        await access_gate.require(request, "LOAD_POLICY", "READ", country)
        return await call(service.device_templates)

    @router.get("/api/v2/admin/calculation-rules/REGION_DATA/tou-areas")
    async def tou_areas(request: Request):
        await actor(request)
        return {"items": await call(service.repository.tou_areas)}

    @router.get(admin)
    async def state(request: Request, key: RuleKey, country: str = country_query):
        await actor(request)
        return await call(service.admin_state, country, key)

    @router.get(admin + "/history")
    async def history(request: Request, key: RuleKey, country: str = country_query):
        await actor(request)
        return await call(service.history, country, key)

    @router.put(admin + "/draft")
    async def save(request: Request, key: RuleKey, body: SaveDraft, country: str = country_query):
        user = await actor(request)
        return await call(service.save, country, key, body.content, body.expectedRevision, user)

    @router.post(admin + "/discard")
    async def discard(request: Request, key: RuleKey, body: DiscardDraft, country: str = country_query):
        user = await actor(request)
        return await call(service.discard, country, key, body.expectedRevision, user)

    @router.post(admin + "/publish")
    async def publish(request: Request, key: RuleKey, body: Publish, country: str = country_query):
        user = await actor(request)
        return await call(service.publish, country, key, body.expectedRevision, body.note, user)

    @router.post(admin + "/restore")
    async def restore(request: Request, key: RuleKey, body: Restore, country: str = country_query):
        user = await actor(request)
        return await call(service.restore, country, key, body.publishedRevision, body.expectedRevision, user)

    return router
