"""Country-scoped Admin maintenance and Desktop published read."""
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import ValidationError

from ..catalog_access import PRODUCT_FEATURE_CODE
from .models import ProposalCatalogError, ProposalKind, RevisionInput, SaveInput

Country = Annotated[str, Query(alias='countryCode', pattern='^[A-Z]{2}$')]


def create_proposal_catalog_router(service, access_gate):
    router = APIRouter()
    admin = '/api/v2/admin/proposal-catalog'

    async def authorize(request, country, operation):
        pairs = request.query_params.multi_items()
        if any(key in ('ownerOemId', 'scopeType') for key, _ in pairs):
            raise HTTPException(403, 'DENIED_OWNER')
        if pairs != [('countryCode', country)]:
            raise HTTPException(422, 'PROPOSAL_CATALOG_QUERY_INVALID')
        context = await access_gate.require(request, PRODUCT_FEATURE_CODE, operation, country)
        if operation == 'MAINTAIN':
            await access_gate.require_platform_administrator(request)
        return context['subject']['user']['userId']

    async def call(action, *args):
        try:
            return await action(*args)
        except ProposalCatalogError as error:
            raise HTTPException(error.status, error.detail) from None

    def parse(model, value):
        try:
            return model.model_validate(value)
        except ValidationError:
            raise HTTPException(422, 'PROPOSAL_CATALOG_REQUEST_INVALID') from None

    @router.get('/api/v2/proposal-catalog')
    async def published(request: Request, response: Response, country: Country):
        await authorize(request, country, 'READ')
        response.headers['Cache-Control'] = 'no-store'
        return await call(service.published, country)

    @router.get(admin + '/{kind}')
    async def list_entries(request: Request, response: Response, kind: ProposalKind, country: Country):
        await authorize(request, country, 'MAINTAIN')
        response.headers['Cache-Control'] = 'no-store'
        return await call(service.list, country, kind)

    @router.put(admin + '/{kind}/{entry_id}')
    async def save(request: Request, response: Response, kind: ProposalKind, entry_id: str, value: dict, country: Country):
        actor = await authorize(request, country, 'MAINTAIN')
        response.headers['Cache-Control'] = 'no-store'
        return await call(service.save, country, kind, entry_id, parse(SaveInput, value), actor)

    @router.post(admin + '/{kind}/{entry_id}/publish')
    async def publish(request: Request, response: Response, kind: ProposalKind, entry_id: str, value: dict, country: Country):
        actor = await authorize(request, country, 'MAINTAIN')
        response.headers['Cache-Control'] = 'no-store'
        return await call(service.publish, country, kind, entry_id, parse(RevisionInput, value).expectedRevision, actor)


    @router.post(admin + '/{kind}/{entry_id}/stop')
    async def stop(request: Request, response: Response, kind: ProposalKind, entry_id: str, value: dict, country: Country):
        actor = await authorize(request, country, 'MAINTAIN')
        response.headers['Cache-Control'] = 'no-store'
        return await call(service.stop, country, kind, entry_id, parse(RevisionInput, value).expectedRevision, actor)

    @router.delete(admin + '/{kind}/{entry_id}')
    async def delete(request: Request, response: Response, kind: ProposalKind, entry_id: str, value: dict, country: Country):
        actor = await authorize(request, country, 'MAINTAIN')
        response.headers['Cache-Control'] = 'no-store'
        return await call(service.delete, country, kind, entry_id, parse(RevisionInput, value).expectedRevision, actor)


    return router
