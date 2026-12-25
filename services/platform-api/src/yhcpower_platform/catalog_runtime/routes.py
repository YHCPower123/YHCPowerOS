from __future__ import annotations

from copy import deepcopy
from typing import Annotated, Literal
import re
import gzip
import json
from hashlib import sha256
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from ..published_answer import PublishedAnswers
from ..geo_grid import LocationResolutionRequest, PriceAreaResolutionRequestV2
from .models import (
    CatalogDraftRequest, CatalogRuntimeError, CatalogMonthRangePreviewRequest,
    CatalogMonthRangeSaveRequest, CatalogMonthRangeConfirmRequest, CatalogStopRequest, CatalogGroupConfirmRequest,
    CatalogMonthRangeCreateRequest, CatalogPolicyPublicationContext,
)
from .local_delete_auth import LocalCatalogDeleteGate
from .region_scope import scope_regions
from .service import CatalogService
from .spot_models import SpotNodeUpload, compact_spot_record
from ..catalog_access import CatalogAccessGate, FEATURES
from ..catalog_distribution.projection import project_response
from ..catalog_distribution.public_notices import public_notice

ActorId = Annotated[UUID, Header(alias="X-YHCPower-Actor-Id", description="M2.5 local audit reference only; not authentication.")]


class ProvincePriceAreaBaselineConfirm(BaseModel):
    fingerprint: str = Field(pattern=r"^[0-9a-f]{64}$")

class ProxyRuleArchiveRequest(BaseModel):
    model_config={'extra':'forbid'}
    expected_fingerprint: str = Field(alias='expectedFingerprint',pattern=r'^[0-9a-f]{64}$')

class ExactCatalogDeleteRequest(BaseModel):
    expected_fingerprint: str = Field(alias="expectedFingerprint", pattern=r"^[0-9a-f]{32}$")

class MonthlyStopRequest(BaseModel):
    effective_month: str = Field(alias="effectiveMonth", pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")
    expected_fingerprint: str = Field(alias="expectedFingerprint", pattern=r"^[0-9a-f]{32}$")


class StorageMaintenanceConfirm(BaseModel):
    model_config={'extra':'forbid'}
    operation: Literal['STOP','DELETE']
    effective_month: str | None = Field(None,alias='effectiveMonth',pattern=r'^[0-9]{4}-(0[1-9]|1[0-2])$')
    expected_fingerprint: str = Field(alias='expectedFingerprint',pattern=r'^[0-9a-f]{64}$')


class SpotNodeScope(BaseModel):
    country_code: str = Field(alias="countryCode",pattern=r"^[A-Z]{2}$")
    scope_type: Literal["GLOBAL","OEM"] = Field("GLOBAL",alias="scopeType")
    owner_oem_id: UUID | None = Field(None,alias="ownerOemId")


class SpotMaintenancePreview(SpotNodeScope):
    operation: Literal["STOP","DELETE"]
    from_month: str | None = Field(None,alias="fromMonth",pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")


class SpotMaintenanceConfirm(SpotMaintenancePreview):
    fingerprint: str = Field(pattern=r"^[0-9a-f]{64}$")



def _legacy_consumer_disabled() -> JSONResponse:
    return JSONResponse(
        status_code=410,
        headers={"Deprecation": "true"},
        content={"contractVersion": "1.0.0", "code": "CONTRACT_VERSION_INCOMPATIBLE",
                 "message": "Use the current v2 price-area catalog query.", "details": []},
    )


def _compact_spot_response(payload):
    """Consumer projection only; admin maintenance retains original records."""
    result = dict(payload)
    if result.get("record") is not None:
        result["record"] = compact_spot_record(result["record"])
    if "records" in result:
        result["records"] = [compact_spot_record(row) for row in result["records"]]
    if "months" in result:
        result["months"] = [_compact_spot_response(month) for month in result["months"]]
    return result


def _spot_consumer_response(request: Request, payload):
    raw = json.dumps(_compact_spot_response(payload), ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    accepts_gzip = any(part.split(";", 1)[0].strip() == "gzip" and not re.search(r";\s*q=0(?:\.0*)?(?:\s*;|\s*$)", part)
                       for part in request.headers.get("accept-encoding", "").split(","))
    content = gzip.compress(raw, mtime=0) if accepts_gzip else raw
    etag = '"' + sha256(content).hexdigest() + '"'
    headers = {"ETag": etag, "Vary": "Accept-Encoding", "Cache-Control": "private, no-cache"}
    if etag in [tag.strip() for tag in request.headers.get("if-none-match", "").split(",")] or request.headers.get("if-none-match") == "*":
        return Response(status_code=304, headers=headers)
    if accepts_gzip:
        headers["Content-Encoding"] = "gzip"
    return Response(content=content, media_type="application/json", headers=headers)


def _encode_price_book(book) -> tuple[bytes, str]:
    parts = {"contractVersion": "1.0.0", "countryCode": book["countryCode"], "year": book["year"], "bindings": book["bindings"],
             **{name: [project_response(part, "business-1") for part in book[name]] for name in ("periods", "prices")}}
    content = gzip.compress(json.dumps(parts, ensure_ascii=False, separators=(",", ":")).encode(), mtime=0)
    return content, '"' + sha256(content).hexdigest()[:32] + '"'


def create_catalog_router(
    service: CatalogService, delete_gate: LocalCatalogDeleteGate | None = None,
    *, access_gate: CatalogAccessGate | None = None,
) -> APIRouter:
    gate = access_gate or CatalogAccessGate(None)
    geo_answers = PublishedAnswers(service, "current_publication_revision", size=128)

    async def authorize_consumer(request: Request):
        path = request.url.path
        if '/catalog/' not in path:
            return
        admin = '/admin/' in path
        # Retired routes expose no catalog content.
        if path in {'/api/v1/catalog/geo-grid/resolve', '/api/v1/catalog/tou-plans',
                    '/api/v1/catalog/tou-plans/effective', '/api/v1/catalog/proxy-tariffs'}:
            return
        catalog_type = path.split('/catalog/', 1)[1].split('/')[0]
        if catalog_type not in FEATURES:
            return
        if catalog_type == 'realtime-tariffs' and not (
            path.startswith('/api/v2/admin/catalog/realtime-tariffs/nodes') or
            path in ('/api/v2/catalog/realtime-tariffs/month','/api/v2/catalog/realtime-tariffs/year','/api/v2/catalog/realtime-tariffs/head')):
            raise CatalogRuntimeError('CONTRACT_VERSION_INCOMPATIBLE','Use the bounded node/month realtime-price routes.',status_code=410)
        if gate.provider is None:
            from fastapi import HTTPException
            raise HTTPException(503, detail='CATALOG_AUTH_NOT_CONFIGURED')
        if admin:
            await gate.require_maintenance_context(request, FEATURES[catalog_type])
        params = dict(request.query_params)
        if request.method in ('POST','PUT','PATCH','DELETE'):
            if await request.body():
                params.update(await request.json())
        if admin and '/month-range' in path:
            selection = params.get('range')
            group_id = request.path_params.get('group_id')
            if group_id:
                group = await service.get_month_range_draft(catalog_type, str(group_id))
                selection = group['range']
            selection = selection or {}
            if not isinstance(selection.get('countryCode'), str) or re.fullmatch('[A-Z]{2}', selection['countryCode']) is None:
                raise CatalogRuntimeError('SCHEMA_INVALID', 'An explicit two-letter country is required.', status_code=422)
            await gate.require(request, FEATURES[catalog_type], 'MAINTAIN', selection.get('countryCode',''), selection.get('scopeType','GLOBAL'), selection.get('ownerOemId'))
            return
        if admin and 'province-price-area-baseline' in path:
            await gate.reject_unscoped_legacy(request)
        if admin and request.method=='GET' and path==f'/api/v1/admin/catalog/{catalog_type}':
            area=params.get('priceAreaObjectId')
            if area:
                from .monthly_catalog import require_month
                try:
                    area=str(UUID(area))
                    country=params['countryCode']
                    if re.fullmatch('[A-Z]{2}',country) is None:raise ValueError()
                    start=require_month(params['fromMonth']) if params.get('fromMonth') else None
                    end=require_month(params['toMonthExclusive']) if params.get('toMonthExclusive') else None
                    if start and end and start>=end:raise ValueError()
                    schema=params.get('schemaVersion')
                    if schema and schema not in ('1.0.0','2.0.0','3.0.0','4.0.0'):raise ValueError()
                except (KeyError,ValueError):
                    raise CatalogRuntimeError('SCHEMA_INVALID','Invalid scoped catalog read.',status_code=422) from None
                countries=await service.repository.get_price_area_countries([area])
                if countries.get(area)!=country:
                    from fastapi import HTTPException
                    raise HTTPException(403,detail='DENIED_COUNTRY')
                scope_type=params.get('scopeType','GLOBAL');owner=params.get('ownerOemId')
                await gate.require(request,FEATURES[catalog_type],'MAINTAIN',country,scope_type,owner)
                records=await service.repository.list_scoped(catalog_type,price_area_object_id=area,
                    schema_version=schema,from_month=start,to_month_exclusive=end,scope_type=scope_type,owner_oem_id=owner,include_trace=False)
            else:
                records=await service.repository.list(catalog_type,include_trace=False)
                ids=list({str(r['data'].get('priceAreaObjectId') or r['release']['objectId']) for r in records
                    if r['data'].get('priceAreaObjectId') or r['release']['categoryCode']=='PRICE_AREA'})
                countries=await service.repository.get_price_area_countries(ids)
            # Authorize the captured values; never reread after this decision.
            region_ids=list({str(r['data']['regionObjectId']) for r in records if r['data'].get('regionObjectId')})
            reference_ids=list({str(ref) for r in records if (ref:=r['data'].get('parentRegionReleaseId') or r['data'].get('regionReleaseId') or r['data'].get('sourceRegionReleaseId'))})
            region_countries,historical_countries=await service.repository.get_region_country_facts(region_ids,reference_ids)
            authorized=[]
            for record in records:
                country=await service.record_country(record,area_countries=countries,region_countries=region_countries,historical_countries=historical_countries)
                if country is None:continue
                release=record['release']
                from fastapi import HTTPException
                try:
                    await gate.require(request,FEATURES[catalog_type],'MAINTAIN',country,release['scopeType'],release.get('ownerOemId'))
                except HTTPException as error:
                    if error.status_code!=403:raise
                    continue
                authorized.append(record)
            request.state.authorized_catalog_records=authorized
            return
        scope = params.get('scope') or {'scopeType': params.get('scopeType', 'GLOBAL'), 'ownerOemId': params.get('ownerOemId')}
        if path in {'/api/v2/catalog/geo-grid/options', '/api/v1/catalog/retail-tou-tariffs/effective', '/api/v2/catalog/retail-tou-tariffs/residential/effective', '/api/v2/admin/catalog/proxy-tariffs/published-year'}:
            # These selectors only return GLOBAL records; query parameters
            # cannot change the actual source whose permission is required.
            scope = {'scopeType': 'GLOBAL', 'ownerOemId': None}
        country = params.get('countryCode')
        release_id = request.path_params.get('release_id')
        if release_id:
            # Resolve the actual record's scope and fixed area country; a caller
            # cannot relabel an OEM record or price-area identity in query params.
            record = await service._required(catalog_type, str(release_id),include_trace=admin)
            request.state.authorized_catalog_record = deepcopy(record)
            scope = {key: record['release'].get(key) for key in ('scopeType', 'ownerOemId')}
            area = record['data'].get('priceAreaObjectId')
            country = await service.record_country(record)
            if admin:
                if country is None:
                    await gate.reject_unscoped_legacy(request)
                await gate.require(request,FEATURES[catalog_type],'MAINTAIN',country,scope['scopeType'],scope.get('ownerOemId'))
        if admin and isinstance(params.get('data'),dict):
            proposed={'release':{**params},'data':params['data']}
            country=await service.record_country(proposed)
            scope={key:params.get(key) for key in ('scopeType','ownerOemId')}
            if country is None:
                await gate.reject_unscoped_legacy(request)
        elif not release_id and params.get('priceAreaObjectId'):
            try:
                area=str(UUID(str(params['priceAreaObjectId'])))
            except ValueError:
                raise CatalogRuntimeError('SCHEMA_INVALID','priceAreaObjectId must be a UUID.',status_code=422) from None
            actual = (await service.repository.get_price_area_countries([area])).get(area)
            if actual is not None and country is not None and actual != country:
                from fastapi import HTTPException
                raise HTTPException(403, detail='DENIED_COUNTRY')
            country = actual or country
        if not isinstance(country,str) or re.fullmatch('[A-Z]{2}',country) is None:
            raise CatalogRuntimeError('SCHEMA_INVALID','An explicit two-letter country is required.',status_code=422)
        request.state.catalog_access_context=await gate.require(request, FEATURES[catalog_type], 'MAINTAIN' if admin else 'READ', country, scope['scopeType'], scope.get('ownerOemId'))


    router=APIRouter(dependencies=[Depends(authorize_consumer)])
    guarded_delete = Depends(delete_gate or LocalCatalogDeleteGate("production", None))

    @router.get('/api/v2/admin/catalog/storage-revenue-references')
    async def storage_revenue_admin(actor_id:ActorId,
        country_code:str=Query(...,alias='countryCode',pattern=r'^[A-Z]{2}$'),
        region_object_id:UUID=Query(...,alias='regionObjectId'),
        business_month:str=Query(...,alias='businessMonth',pattern=r'^[0-9]{4}-(0[1-9]|1[0-2])$'),
        project_type:Literal['UTILITY_SCALE','COMMERCIAL_INDUSTRIAL']=Query('UTILITY_SCALE',alias='projectType'),
        scope_type:Literal['GLOBAL','OEM']=Query('GLOBAL',alias='scopeType'),
        owner_oem_id:UUID|None=Query(None,alias='ownerOemId')):
        return await service.read_storage_revenue_references(country_code=country_code,
            region_object_id=str(region_object_id),business_month=business_month,project_type=project_type,
            scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id),include_drafts=True)

    @router.get('/api/v2/catalog/storage-revenue-references')
    async def storage_revenue_public(
        country_code:str=Query(...,alias='countryCode',pattern=r'^[A-Z]{2}$'),
        region_object_id:UUID=Query(...,alias='regionObjectId'),
        business_month:str=Query(...,alias='businessMonth',pattern=r'^[0-9]{4}-(0[1-9]|1[0-2])$'),
        project_type:Literal['UTILITY_SCALE','COMMERCIAL_INDUSTRIAL']=Query('UTILITY_SCALE',alias='projectType'),
        scope_type:Literal['GLOBAL','OEM']=Query('GLOBAL',alias='scopeType'),
        owner_oem_id:UUID|None=Query(None,alias='ownerOemId')):
        return await service.read_storage_revenue_references(country_code=country_code,
            region_object_id=str(region_object_id),business_month=business_month,project_type=project_type,
            scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id))

    @router.get('/api/v2/admin/catalog/storage-revenue-references/{release_id}/maintenance/preview',dependencies=[guarded_delete])
    async def storage_revenue_maintenance_preview(release_id:UUID,actor_id:ActorId,
        operation:Literal['STOP','DELETE']=Query(...),
        effective_month:str|None=Query(None,alias='effectiveMonth',pattern=r'^[0-9]{4}-(0[1-9]|1[0-2])$')):
        return await service.preview_storage_revenue_maintenance(str(release_id),operation,effective_month)

    @router.post('/api/v2/admin/catalog/storage-revenue-references/{release_id}/maintenance',dependencies=[guarded_delete])
    async def storage_revenue_maintenance(release_id:UUID,payload:StorageMaintenanceConfirm,actor_id:ActorId):
        return await service.apply_storage_revenue_maintenance(str(release_id),payload.operation,
            payload.effective_month,payload.expected_fingerprint,str(actor_id))

    @router.get('/api/v2/admin/catalog/esg-market-references')
    async def market_admin(actor_id:ActorId,
        country_code:str=Query(...,alias='countryCode',pattern=r'^[A-Z]{2}$'),
        region_object_id:UUID|None=Query(None,alias='regionObjectId'),
        scope_type:Literal['GLOBAL','OEM']=Query('GLOBAL',alias='scopeType'),
        owner_oem_id:UUID|None=Query(None,alias='ownerOemId')):
        return await service.read_market_references(country_code=country_code,
            region_object_id=None if region_object_id is None else str(region_object_id),
            scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id),include_drafts=True)

    @router.get('/api/v2/admin/catalog/proxy-tariff-rules')
    async def proxy_rules_admin(actor_id:ActorId,country_code:str=Query(...,alias='countryCode',pattern=r'^[A-Z]{2}$'),region_object_id:UUID=Query(...,alias='regionObjectId'),scope_type:Literal['GLOBAL','OEM']=Query('GLOBAL',alias='scopeType'),owner_oem_id:UUID|None=Query(None,alias='ownerOemId')):
        return await service.read_proxy_tariff_rules(country_code=country_code,region_object_id=str(region_object_id),scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id),include_drafts=True)

    @router.get('/api/v2/catalog/proxy-tariff-rules')
    async def proxy_rules_read(country_code:str=Query(...,alias='countryCode',pattern=r'^[A-Z]{2}$'),region_object_id:UUID|None=Query(None,alias='regionObjectId'),scope_type:Literal['GLOBAL','OEM']=Query('GLOBAL',alias='scopeType'),owner_oem_id:UUID|None=Query(None,alias='ownerOemId')):
        return await service.read_proxy_tariff_rules(country_code=country_code,region_object_id=None if region_object_id is None else str(region_object_id),scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id))

    # Logical removal retains payload/source/version bytes and exact references.
    # Existing trusted maintenance scope and session CSRF gates still apply.
    @router.get('/api/v2/admin/catalog/proxy-tariff-rules/{release_id}/archive-preview')
    async def proxy_rule_archive_preview(release_id:UUID,actor_id:ActorId):
        return await service.proxy_rule_archive_preview(str(release_id))

    @router.post('/api/v2/admin/catalog/proxy-tariff-rules/{release_id}/archive')
    async def proxy_rule_archive(release_id:UUID,payload:ProxyRuleArchiveRequest,actor_id:ActorId):
        return await service.archive_proxy_rule(str(release_id),payload.expected_fingerprint,str(actor_id))

    @router.get('/api/v2/catalog/proxy-tariff-rules/effective')
    async def proxy_rule_effective(country_code:str=Query(...,alias='countryCode',pattern=r'^[A-Z]{2}$'),region_object_id:UUID=Query(...,alias='regionObjectId'),business_month:str=Query(...,alias='businessMonth',pattern=r'^[0-9]{4}-(0[1-9]|1[0-2])$'),scope_type:Literal['GLOBAL','OEM']=Query('GLOBAL',alias='scopeType'),owner_oem_id:UUID|None=Query(None,alias='ownerOemId'),price_area_object_id:UUID|None=Query(None,alias='priceAreaObjectId'),user_category:str|None=Query(None,alias='userCategory',max_length=2000),user_type:str|None=Query(None,alias='userType',max_length=2000),voltage_level:str|None=Query(None,alias='voltageLevel',max_length=2000),billing_mode:str|None=Query(None,alias='billingMode',max_length=2000),tax_included:bool|None=Query(None,alias='taxIncluded'),area_key:str|None=Query(None,alias='areaKey',pattern=r'^[A-Z0-9][A-Z0-9_-]{0,63}$')):
        return await service.resolve_proxy_tariff_rule(country_code=country_code,region_object_id=str(region_object_id),business_month=business_month,scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id),dimensions=dict(areaKey=area_key,priceAreaObjectId=None if price_area_object_id is None else str(price_area_object_id),userCategory=user_category,userType=user_type,voltageLevel=voltage_level,billingMode=billing_mode,taxIncluded=tax_included))

    @router.get('/api/v2/catalog/proxy-tariff-rules/head')
    async def proxy_rules_head(country_code:str=Query(...,alias='countryCode',pattern=r'^[A-Z]{2}$'),scope_type:Literal['GLOBAL']=Query('GLOBAL',alias='scopeType')):
        return await service.read_model_reference_head(country_code=country_code,scope_type=scope_type)

    @router.get('/api/v2/catalog/model-references/head')
    async def model_references_head(
        country_code: str = Query(..., alias='countryCode', pattern=r'^[A-Z]{2}$'),
        scope_type: Literal['GLOBAL', 'OEM'] = Query('GLOBAL', alias='scopeType'),
        owner_oem_id: UUID | None = Query(None, alias='ownerOemId')):
        return await service.read_model_reference_head(country_code=country_code,
            scope_type=scope_type, owner_oem_id=None if owner_oem_id is None else str(owner_oem_id))

    @router.get('/api/v2/catalog/esg-market-references')
    async def market_public(
        country_code:str=Query(...,alias='countryCode',pattern=r'^[A-Z]{2}$'),
        region_object_id:UUID|None=Query(None,alias='regionObjectId'),
        scope_type:Literal['GLOBAL','OEM']=Query('GLOBAL',alias='scopeType'),
        owner_oem_id:UUID|None=Query(None,alias='ownerOemId')):
        return await service.read_market_references(country_code=country_code,
            region_object_id=None if region_object_id is None else str(region_object_id),
            scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id))

    @router.get("/api/v2/admin/catalog/mechanism-prices")
    async def mechanism_admin(actor_id: ActorId,
        country_code: str = Query(..., alias="countryCode", pattern=r"^[A-Z]{2}$"),
        region_object_id: UUID = Query(..., alias="regionObjectId"),
        scope_type: Literal["GLOBAL", "OEM"] = Query("GLOBAL", alias="scopeType"),
        owner_oem_id: UUID | None = Query(None, alias="ownerOemId")):
        return await service.read_mechanism(country_code=country_code, region_object_id=str(region_object_id),
            scope_type=scope_type, owner_oem_id=None if owner_oem_id is None else str(owner_oem_id), include_drafts=True)

    @router.get('/api/v2/admin/catalog/province-carbon-references')
    async def carbon_admin(actor_id: ActorId,
        country_code: str = Query(..., alias='countryCode', pattern=r'^[A-Z]{2}$'),
        region_object_id: UUID = Query(..., alias='regionObjectId'),
        scope_type: Literal['GLOBAL','OEM'] = Query('GLOBAL',alias='scopeType'),
        owner_oem_id: UUID | None = Query(None,alias='ownerOemId')):
        return await service.read_carbon(country_code=country_code,region_object_id=str(region_object_id),
            scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id),include_drafts=True)

    @router.get('/api/v2/catalog/province-carbon-references')
    async def carbon_options(
        country_code: str = Query(..., alias='countryCode', pattern=r'^[A-Z]{2}$'),
        region_object_id: UUID = Query(..., alias='regionObjectId'),
        scope_type: Literal['GLOBAL','OEM'] = Query('GLOBAL',alias='scopeType'),
        owner_oem_id: UUID | None = Query(None,alias='ownerOemId')):
        return await service.read_carbon(country_code=country_code,region_object_id=str(region_object_id),
            scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id))

    @router.get("/api/v2/catalog/mechanism-prices")
    async def mechanism_options(
        country_code: str = Query(..., alias="countryCode", pattern=r"^[A-Z]{2}$"),
        region_object_id: UUID = Query(..., alias="regionObjectId"),
        scope_type: Literal["GLOBAL", "OEM"] = Query("GLOBAL", alias="scopeType"),
        owner_oem_id: UUID | None = Query(None, alias="ownerOemId")):
        return await service.read_mechanism(country_code=country_code, region_object_id=str(region_object_id),
            scope_type=scope_type, owner_oem_id=None if owner_oem_id is None else str(owner_oem_id))

    @router.get("/api/v2/catalog/mechanism-prices/effective")
    async def mechanism_effective(
        country_code: str = Query(..., alias="countryCode", pattern=r"^[A-Z]{2}$"),
        region_object_id: UUID = Query(..., alias="regionObjectId"),
        model_code: Literal["PV", "WIND"] = Query(..., alias="modelCode"),
        project_type: Literal["RESIDENTIAL", "COMMERCIAL_INDUSTRIAL", "UTILITY_SCALE"] = Query(..., alias="projectType"),
        project_batch: str | None = Query(None, alias="projectBatch", min_length=1, max_length=2000),
        price_area_object_id: UUID | None = Query(None, alias='priceAreaObjectId'),
        installation_scope: Literal['ONSHORE','OFFSHORE'] | None = Query(None,alias='installationScope'),
        competition_category: Literal['INDEPENDENT','UNIFIED'] | None = Query(None,alias='competitionCategory'),
        month: str = Query(..., pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$"),
        scope_type: Literal["GLOBAL", "OEM"] = Query("GLOBAL", alias="scopeType"),
        owner_oem_id: UUID | None = Query(None, alias="ownerOemId")):
        return await service.read_mechanism(country_code=country_code, region_object_id=str(region_object_id),
            model_code=model_code, project_type=project_type, project_batch=project_batch, month=month,
            price_area_object_id=None if price_area_object_id is None else str(price_area_object_id),
            installation_scope=installation_scope, competition_category=competition_category,
            scope_type=scope_type, owner_oem_id=None if owner_oem_id is None else str(owner_oem_id))

    def spot_scope(payload):
        return dict(scope_type=payload.scope_type,owner_oem_id=None if payload.owner_oem_id is None else str(payload.owner_oem_id))

    @router.get("/api/v2/admin/catalog/realtime-tariffs/nodes")
    async def spot_nodes(actor_id:ActorId,country_code:str=Query(...,alias="countryCode",pattern=r"^[A-Z]{2}$"),
        year:int=Query(...,ge=1,le=9998),region_object_id:UUID|None=Query(None,alias="regionObjectId"),
        month:str|None=Query(None,alias="businessMonth",pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$"),
        scope_type:Literal["GLOBAL","OEM"]=Query("GLOBAL",alias="scopeType"),owner_oem_id:UUID|None=Query(None,alias="ownerOemId")):
        return await service.list_spot_nodes(country_code=country_code,year=year,region_object_id=None if region_object_id is None else str(region_object_id),
            month=month,
            scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id))

    @router.post("/api/v2/admin/catalog/realtime-tariffs/nodes/drafts",status_code=201)
    async def spot_upload(payload:SpotNodeUpload,actor_id:ActorId):
        return await service.save_spot_upload(payload,str(actor_id))

    @router.post("/api/v2/admin/catalog/realtime-tariffs/nodes/{node_id}/publish")
    async def spot_publish(node_id:UUID,payload:SpotNodeScope,actor_id:ActorId):
        return await service.publish_spot_node(payload.country_code,str(node_id),str(actor_id),**spot_scope(payload))

    @router.get("/api/v2/admin/catalog/realtime-tariffs/nodes/{node_id}/year")
    async def spot_admin_year(node_id:UUID,actor_id:ActorId,country_code:str=Query(...,alias="countryCode",pattern=r"^[A-Z]{2}$"),year:int=Query(...,ge=1,le=9998),
        scope_type:Literal["GLOBAL","OEM"]=Query("GLOBAL",alias="scopeType"),owner_oem_id:UUID|None=Query(None,alias="ownerOemId")):
        return await service.read_spot_admin(country_code=country_code,node_id=str(node_id),year=year,
            scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id))

    @router.get("/api/v2/admin/catalog/realtime-tariffs/nodes/{node_id}/month")
    async def spot_admin_month(node_id:UUID,actor_id:ActorId,country_code:str=Query(...,alias="countryCode",pattern=r"^[A-Z]{2}$"),month:str=Query(...,alias="businessMonth",pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$"),
        scope_type:Literal["GLOBAL","OEM"]=Query("GLOBAL",alias="scopeType"),owner_oem_id:UUID|None=Query(None,alias="ownerOemId")):
        return await service.read_spot_admin(country_code=country_code,node_id=str(node_id),month=month,
            scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id))

    @router.post("/api/v2/admin/catalog/realtime-tariffs/nodes/{node_id}/maintenance/preview")
    async def spot_preview(node_id:UUID,payload:SpotMaintenancePreview,actor_id:ActorId):
        return await service.preview_spot_maintenance(payload.country_code,str(node_id),payload.operation,
            from_month=payload.from_month,**spot_scope(payload))

    @router.post("/api/v2/admin/catalog/realtime-tariffs/nodes/{node_id}/maintenance")
    async def spot_maintain(node_id:UUID,payload:SpotMaintenanceConfirm,actor_id:ActorId):
        return await service.maintain_spot_node(payload.country_code,str(node_id),payload.operation,payload.fingerprint,str(actor_id),
            from_month=payload.from_month,**spot_scope(payload))

    @router.get("/api/v2/catalog/realtime-tariffs/head")
    async def spot_head(country_code:str=Query(...,alias="countryCode",pattern=r"^[A-Z]{2}$"),
        scope_type:Literal["GLOBAL","OEM"]=Query("GLOBAL",alias="scopeType"),owner_oem_id:UUID|None=Query(None,alias="ownerOemId")):
        return await service.spot_head(country_code=country_code,scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id))

    @router.get("/api/v2/catalog/realtime-tariffs/month")
    async def spot_month(request:Request,country_code:str=Query(...,alias="countryCode",pattern=r"^[A-Z]{2}$"),region_object_id:UUID=Query(...,alias="regionObjectId"),
        month:str=Query(...,alias="businessMonth",pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$"),node_id:UUID|None=Query(None,alias="nodeId"),
        scope_type:Literal["GLOBAL","OEM"]=Query("GLOBAL",alias="scopeType"),owner_oem_id:UUID|None=Query(None,alias="ownerOemId")):
        return _spot_consumer_response(request,await service.select_spot_month(country_code=country_code,region_object_id=str(region_object_id),business_month=month,
            node_id=None if node_id is None else str(node_id),scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id)))

    @router.get("/api/v2/catalog/realtime-tariffs/year")
    async def spot_year(request:Request,country_code:str=Query(...,alias="countryCode",pattern=r"^[A-Z]{2}$"),region_object_id:UUID=Query(...,alias="regionObjectId"),
        year:int=Query(...,ge=1,le=9998),node_id:UUID|None=Query(None,alias="nodeId"),
        include_navigation:bool=Query(False,alias="includeNavigation"),
        scope_type:Literal["GLOBAL","OEM"]=Query("GLOBAL",alias="scopeType"),owner_oem_id:UUID|None=Query(None,alias="ownerOemId")):
        return _spot_consumer_response(request,await service.select_spot_year(country_code=country_code,region_object_id=str(region_object_id),year=year,
            node_id=None if node_id is None else str(node_id),scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id),include_navigation=include_navigation))

    @router.post("/api/v2/admin/catalog/{catalog_type}/month-range/preview")
    async def preview_month_group(catalog_type: str, payload: CatalogMonthRangePreviewRequest, actor_id: ActorId):
        patch = payload.patch if payload.operation == "UPDATE" or payload.patch else None
        return await service.preview_month_range(catalog_type, payload.range, payload.operation, patch)

    @router.post("/api/v2/admin/catalog/{catalog_type}/month-range/drafts")
    async def save_month_group(catalog_type: str, payload: CatalogMonthRangeSaveRequest, actor_id: ActorId):
        return await service.save_month_range_draft(catalog_type, payload.range, payload.patch,
            payload.expected_fingerprint, str(actor_id),
            group_id=None if payload.group_id is None else str(payload.group_id),
            member_patches=None if payload.member_patches is None else {str(k): v for k, v in payload.member_patches.items()})

    @router.post("/api/v2/admin/catalog/{catalog_type}/month-range/create", status_code=201)
    async def create_month_group(catalog_type: str, payload: CatalogMonthRangeCreateRequest, actor_id: ActorId):
        return await service.create_month_range_draft(catalog_type, payload.range,
            [dict(schemaVersion=row.schema_version, draft=row.draft) for row in payload.rows], str(actor_id))

    @router.get("/api/v2/admin/catalog/{catalog_type}/month-range/drafts/{group_id}")
    async def reload_month_group(catalog_type: str, group_id: UUID, actor_id: ActorId):
        return await service.get_month_range_draft(catalog_type, str(group_id))

    @router.delete("/api/v2/admin/catalog/{catalog_type}/month-range/drafts/{group_id}", status_code=204)
    async def abandon_month_group(catalog_type: str, group_id: UUID, payload: CatalogGroupConfirmRequest, actor_id: ActorId):
        await service.abandon_month_range_draft(catalog_type, str(group_id), payload.expected_fingerprint)
        return Response(status_code=204)

    @router.post("/api/v2/admin/catalog/{catalog_type}/month-range/drafts/{group_id}/publication/preview")
    async def preview_month_group_publication(catalog_type: str, group_id: UUID, actor_id: ActorId):
        return await service.preview_month_range_draft_publication(catalog_type, str(group_id))

    @router.post("/api/v2/admin/catalog/{catalog_type}/month-range/drafts/{group_id}/publish")
    async def publish_month_group(catalog_type: str, group_id: UUID, payload: CatalogGroupConfirmRequest, actor_id: ActorId):
        return await service.publish_month_range_draft(catalog_type, str(group_id), payload.expected_fingerprint, str(actor_id))

    @router.post("/api/v2/admin/catalog/proxy-tariffs/month-range/stop")
    async def stop_proxy_tariffs(payload: CatalogMonthRangeConfirmRequest, actor_id: ActorId):
        # Reversible, so MAINTAIN on the exact target is enough. Deletion keeps its own gate.
        return await service.stop_month_range("proxy-tariffs", payload.range, payload.expected_fingerprint, str(actor_id))

    @router.post("/api/v2/admin/catalog/proxy-tariffs/month-range/restore")
    async def restore_proxy_tariffs(payload: CatalogMonthRangeConfirmRequest, actor_id: ActorId):
        return await service.restore_month_range("proxy-tariffs", payload.range, payload.expected_fingerprint, str(actor_id))

    @router.post("/api/v2/admin/catalog/{catalog_type}/month-range/stop", dependencies=[guarded_delete])
    async def stop_month_group(catalog_type: str, payload: CatalogMonthRangeConfirmRequest, actor_id: ActorId):
        return await service.stop_month_range(catalog_type, payload.range, payload.expected_fingerprint, str(actor_id))

    @router.delete("/api/v2/admin/catalog/{catalog_type}/month-range", dependencies=[guarded_delete])
    async def delete_month_group(catalog_type: str, payload: CatalogMonthRangeConfirmRequest, actor_id: ActorId):
        return await service.delete_month_range(catalog_type, payload.range, payload.expected_fingerprint, str(actor_id))

    # Stopping is reversible, so MAINTAIN on the exact record is enough, as for proxy tariffs.
    @router.get("/api/v2/admin/catalog/tou-plans/{release_id}/shared-areas")
    async def tou_shared_areas(request: Request, release_id: UUID, actor_id: ActorId):
        return {"priceAreaObjectIds": await service.repository.stopped_with(
            request.state.authorized_catalog_record["data"]["priceAreaObjectId"])}

    @router.post("/api/v2/admin/catalog/{catalog_type}/{release_id}/stop")
    async def stop_record(request: Request, catalog_type: Literal["tou-plans", "storage-revenue-references"], release_id: UUID,
                          payload: CatalogStopRequest, actor_id: ActorId):
        return await service.set_stopped_month(catalog_type, request.state.authorized_catalog_record, payload.effective_month, str(actor_id))

    @router.post("/api/v2/admin/catalog/{catalog_type}/{release_id}/restore")
    async def restore_record(request: Request, catalog_type: Literal["tou-plans", "storage-revenue-references"], release_id: UUID, actor_id: ActorId):
        return await service.set_stopped_month(catalog_type, request.state.authorized_catalog_record, None, str(actor_id))

    @router.get("/api/v2/admin/catalog/tou-plans/{release_id}/current-delete/preview", dependencies=[guarded_delete])
    async def preview_tou_current_delete(release_id:UUID,actor_id:ActorId):
        return await service.preview_tou_current_delete(str(release_id))

    @router.delete("/api/v2/admin/catalog/tou-plans/{release_id}/current-delete", dependencies=[guarded_delete])
    async def delete_tou_current_exact(release_id:UUID,payload:ExactCatalogDeleteRequest,actor_id:ActorId):
        return await service.delete_tou_current_exact(str(release_id),payload.expected_fingerprint,str(actor_id))

    @router.get("/api/v2/admin/catalog/retail-tou-tariffs/{release_id}/current-delete/preview", dependencies=[guarded_delete])
    async def preview_retail_tou_current_delete(release_id:UUID,actor_id:ActorId):
        return await service.preview_retail_tou_current_delete(str(release_id))

    @router.delete("/api/v2/admin/catalog/retail-tou-tariffs/{release_id}/current-delete", dependencies=[guarded_delete])
    async def delete_retail_tou_current_exact(release_id:UUID,payload:ExactCatalogDeleteRequest,actor_id:ActorId):
        return await service.delete_retail_tou_current_exact(str(release_id),payload.expected_fingerprint,str(actor_id))

    @router.post("/api/v2/admin/catalog/tou-plans/{release_id}/monthly-stop", dependencies=[guarded_delete])
    async def stop_tou_monthly(release_id:UUID,payload:MonthlyStopRequest,actor_id:ActorId):
        return await service.stop_tou_monthly(str(release_id),payload.effective_month,payload.expected_fingerprint,str(actor_id))

    @router.get("/api/v2/admin/catalog/tou-plans/{release_id}/monthly-stop/preview", dependencies=[guarded_delete])
    async def preview_tou_monthly_stop(release_id:UUID,actor_id:ActorId,effective_month:str=Query(...,alias="effectiveMonth",pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")):
        return await service.preview_tou_monthly_stop(str(release_id),effective_month)

    @router.get("/api/v2/admin/catalog/geo-grid/{release_id}/monthly-stop/preview", dependencies=[guarded_delete])
    async def preview_geo_monthly_stop(release_id:UUID,actor_id:ActorId,effective_month:str=Query(...,alias="effectiveMonth",pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")):
        return await service.preview_geo_monthly_stop(str(release_id),effective_month)

    @router.post("/api/v2/admin/catalog/geo-grid/{release_id}/monthly-stop", dependencies=[guarded_delete])
    async def stop_geo_monthly(release_id:UUID,payload:MonthlyStopRequest,actor_id:ActorId):
        return await service.stop_geo_monthly(str(release_id),payload.effective_month,payload.expected_fingerprint,str(actor_id))

    @router.get("/api/v2/admin/catalog/geo-grid/bindings/{release_id}/current-delete/preview", dependencies=[guarded_delete])
    async def preview_geo_binding_current_delete(release_id:UUID,actor_id:ActorId):
        return await service.preview_geo_binding_current_delete(str(release_id))

    @router.delete("/api/v2/admin/catalog/geo-grid/bindings/{release_id}/current-delete", dependencies=[guarded_delete])
    async def delete_geo_binding_current_exact(release_id:UUID,payload:ExactCatalogDeleteRequest,actor_id:ActorId):
        return await service.delete_geo_binding_current_exact(str(release_id),payload.expected_fingerprint,str(actor_id))

    @router.get("/api/v2/admin/catalog/geo-grid/base/{release_id}/current-delete/preview", dependencies=[guarded_delete])
    async def preview_geo_base_current_delete(release_id:UUID,actor_id:ActorId):
        return await service.preview_geo_base_current_delete(str(release_id))

    @router.delete("/api/v2/admin/catalog/geo-grid/base/{release_id}/current-delete", dependencies=[guarded_delete])
    async def delete_geo_base_current_exact(release_id:UUID,payload:ExactCatalogDeleteRequest,actor_id:ActorId):
        return await service.delete_geo_base_current_exact(str(release_id),payload.expected_fingerprint,str(actor_id))

    @router.get("/api/v2/admin/catalog/proxy-tariffs/published-year")
    async def published_tariff_year(actor_id:ActorId,price_area_object_id:UUID=Query(...,alias="priceAreaObjectId"),year:int=Query(...,ge=2023,le=9998)):
        return await service.list_published_tariff_year(str(price_area_object_id),year)

    @router.get("/api/v1/admin/catalog/{catalog_type}")
    async def list_admin(request:Request,catalog_type:str,actor_id:ActorId):
        return {'items':request.state.authorized_catalog_records}
    @router.post("/api/v1/admin/catalog/{catalog_type}",status_code=201)
    async def create(catalog_type:str,payload:CatalogDraftRequest,actor_id:ActorId):
        if catalog_type == "tou-plans":
            raise CatalogRuntimeError("LEGACY_TOU_WRITE_DISABLED", "Create current TOU data with the versioned v2 Admin route.", status_code=409)
        return await service.create_draft(catalog_type,payload,str(actor_id))
    @router.post("/api/v2/admin/catalog/{catalog_type}",status_code=201)
    async def create_v2(catalog_type:str,payload:CatalogDraftRequest,actor_id:ActorId,schema_version:Literal["2.0.0","3.0.0","4.0.0","5.0.0"]=Query(...,alias="schemaVersion")):
        allowed={"PROXY_TARIFF_RULE":("2.0.0",),"ADMIN_REGION":("2.0.0",),"REGION_PRICE_AREA_BINDING":("2.0.0",),"TOU_PLAN":("3.0.0","4.0.0"),"PROXY_TARIFF":("3.0.0",),"RETAIL_TOU_TARIFF":("2.0.0",),"MECHANISM_PRICE":("2.0.0","3.0.0","4.0.0","5.0.0"),"PROVINCE_CARBON_REFERENCE":("2.0.0",),"ESG_MARKET_REFERENCE":("2.0.0",)}
        if schema_version not in allowed.get(payload.category_code, ()):
            raise CatalogRuntimeError("SCHEMA_INVALID","Category and schema version do not match.",status_code=422)
        return await service.create_draft(catalog_type,payload,str(actor_id),schema_version=schema_version)
    @router.get("/api/v2/admin/catalog/geo-grid/province-price-area-baseline/preview")
    async def preview_province_price_area_baseline(actor_id:ActorId):
        return await service.preview_province_price_area_baseline()
    @router.post("/api/v2/admin/catalog/geo-grid/province-price-area-baseline/publish")
    async def publish_province_price_area_baseline(payload:ProvincePriceAreaBaselineConfirm,actor_id:ActorId):
        return await service.publish_province_price_area_baseline(payload.fingerprint,str(actor_id))
    @router.get("/api/v1/admin/catalog/{catalog_type}/{release_id}")
    async def detail(request:Request,catalog_type:str,release_id:UUID,actor_id:ActorId): return request.state.authorized_catalog_record
    @router.get("/api/v1/admin/catalog/{catalog_type}/{release_id}/validation")
    async def validation(request:Request,catalog_type:str,release_id:UUID,actor_id:ActorId): return await service.get_admin_validation(catalog_type,str(release_id),authorized_record=request.state.authorized_catalog_record)
    @router.put("/api/v1/admin/catalog/{catalog_type}/{release_id}")
    async def update(request:Request,catalog_type:str,release_id:UUID,payload:CatalogDraftRequest,actor_id:ActorId): return await service.update_draft(catalog_type,str(release_id),payload,str(actor_id),authorized_record=request.state.authorized_catalog_record)
    @router.post("/api/v1/admin/catalog/{catalog_type}/{release_id}/copy",status_code=201)
    async def copy(request:Request,catalog_type:str,release_id:UUID,actor_id:ActorId): return await service.copy_to_draft(catalog_type,str(release_id),str(actor_id),authorized_record=request.state.authorized_catalog_record)
    @router.post("/api/v1/admin/catalog/{catalog_type}/{release_id}/publish")
    async def publish(request:Request,catalog_type:str,release_id:UUID,actor_id:ActorId,payload:CatalogPolicyPublicationContext|None=None):
        if catalog_type == "tou-plans":
            record = await service.get_admin(catalog_type, str(release_id))
            if record["release"].get("schemaVersion") not in ("3.0.0", "4.0.0"):
                raise CatalogRuntimeError("LEGACY_TOU_WRITE_DISABLED", "Historical TOU formats cannot publish current data.", status_code=409)
        return await service.publish(catalog_type,str(release_id),str(actor_id), authorized_record=request.state.authorized_catalog_record,
            policy_context=payload.model_dump(mode='json',by_alias=True) if payload is not None else None)
    @router.post("/api/v1/admin/catalog/{catalog_type}/{release_id}/inactivate")
    async def inactivate(catalog_type:str,release_id:UUID,actor_id:ActorId): return await service.inactivate(catalog_type,str(release_id),str(actor_id))

    @router.post("/api/v1/catalog/geo-grid/resolve",deprecated=True)
    async def resolve(payload:LocationResolutionRequest,response:Response):
        return _legacy_consumer_disabled()

    @router.get("/api/v2/catalog/geo-grid/options")
    async def published_geo_options(request:Request,country_code:str=Query(...,alias="countryCode"),business_month:str|None=Query(None,alias="businessMonth",pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$"),
                                    region_scope:Literal["PROVINCES"]|None=Query(None,alias="regionScope"),province_object_id:UUID|None=Query(None,alias="provinceObjectId")):
        if region_scope is not None and province_object_id is not None:
            raise CatalogRuntimeError('SCHEMA_INVALID','regionScope and provinceObjectId cannot be combined.',status_code=422)
        async def published():
            return await service.list_published_geo_options(country_code,f'{business_month or "0001-01"}-01T00:00:00Z',business_month=business_month,metadata_only=business_month is None)
        from ..catalog_access import authorize_catalog_access
        # Which countries a reader may choose differs between readers, so it is part of what the answer is kept under.
        countries = {item["countryCode"] for item in (await published())["countries"] if authorize_catalog_access(request.state.catalog_access_context,
            {'countryCode':item['countryCode'],'featureCode':'GEO_GRID','operation':'READ','scope':{'scopeType':'GLOBAL','ownerOemId':None}},allow_test=gate.allow_test)['allowed']}
        province = None if province_object_id is None else str(province_object_id)
        async def answer():
            result = await published()
            return {"contractVersion":"2.0.0",**result,"countries":[item for item in result["countries"] if item["countryCode"] in countries],
                    "regions":scope_regions(result["regions"],provinces_only=region_scope is not None,province_object_id=province)}
        return await geo_answers.respond(request,(country_code,business_month,region_scope,province,frozenset(countries)),answer)

    @router.post("/api/v2/catalog/geo-grid/resolve")
    async def resolve_v2(payload:PriceAreaResolutionRequestV2, include_navigation:bool=Query(False,alias="includeNavigation"), catalog_type:Literal["proxy-tariffs","proxy-tariffs-maintenance","tou-plans"]=Query("proxy-tariffs",alias="catalogType"),projection:Literal['legacy','business-1']=Query('legacy')):
        selection=dict(
            include_selection_record=projection=='business-1',
            catalog_type=catalog_type,
            country_code=payload.country_code,
            province_object_id=str(payload.province_object_id),
            city_object_id=None if payload.city_object_id is None else str(payload.city_object_id),
            county_object_id=None if payload.county_object_id is None else str(payload.county_object_id),
            grid_area_object_id=None if payload.grid_area_object_id is None else str(payload.grid_area_object_id),
            requested_price_area_object_id=None if payload.price_area_object_id is None else str(payload.price_area_object_id),
            scope_type=payload.scope.scope_type.value,
            owner_oem_id=None if payload.scope.owner_oem_id is None else str(payload.scope.owner_oem_id),
        )
        result = (await service.resolve_price_area_months(payload.business_months, include_navigation=include_navigation, **selection)
                  if payload.business_months is not None else await service.resolve_price_area_month(
                      include_navigation=include_navigation, **selection, effective_at=f'{payload.business_month}-01T00:00:00Z', business_month=payload.business_month))
        return {"contractVersion":"2.0.0",**result}

    @router.get("/api/v2/catalog/price-book")
    async def price_book(request: Request, country_code: str = Query(..., alias="countryCode", pattern=r"^[A-Z]{2}$"),
                         province_object_id: UUID = Query(..., alias="provinceObjectId"),
                         city_object_id: UUID | None = Query(None, alias="cityObjectId"),
                         county_object_id: UUID | None = Query(None, alias="countyObjectId"),
                         year: int = Query(..., ge=2023, le=9998),
                         scope_type: Literal["GLOBAL", "OEM"] = Query("GLOBAL", alias="scopeType"),
                         owner_oem_id: UUID | None = Query(None, alias="ownerOemId")):
        """The price areas, periods and purchase prices of one place for a year; always sent compressed."""
        owner = None if owner_oem_id is None else str(owner_oem_id)
        # The answer carries three kinds of data. The first was already checked for the whole route.
        for feature in (FEATURES["tou-plans"], FEATURES["proxy-tariffs"]):
            await gate.require(request, feature, "READ", country_code, scope_type, owner, context=request.state.catalog_access_context)
        content, tag = await service.price_book(
            year, _encode_price_book, country_code=country_code, province_object_id=str(province_object_id),
            city_object_id=None if city_object_id is None else str(city_object_id),
            county_object_id=None if county_object_id is None else str(county_object_id),
            scope_type=scope_type, owner_oem_id=owner)
        headers = {"ETag": tag, "Cache-Control": "private, no-cache"}
        if tag in [value.strip() for value in request.headers.get("if-none-match", "").split(",")]:
            return Response(status_code=304, headers=headers)
        return Response(content, media_type="application/json", headers={**headers, "Content-Encoding": "gzip"})

    @router.get("/api/v1/catalog/tou-plans",deprecated=True)
    async def tou_list(response:Response,region_release_id:UUID|None=Query(None,alias="regionReleaseId"),grid_area_release_id:UUID|None=Query(None,alias="gridAreaReleaseId"),user_category_code:str|None=Query(None,alias="userCategoryCode",pattern=r"^[A-Z][A-Z0-9_]{1,63}$"),voltage_level_code:str|None=Query(None,alias="voltageLevelCode",pattern=r"^[A-Z][A-Z0-9_]{1,63}$"),user_category:str|None=Query(None,alias="userCategory",min_length=1,max_length=128),voltage_level:str|None=Query(None,alias="voltageLevel",min_length=1,max_length=128)):
        return _legacy_consumer_disabled()
    @router.get("/api/v1/catalog/tou-plans/effective",deprecated=True)
    async def tou_effective(response:Response,region_release_id:UUID=Query(...,alias="regionReleaseId"),simulation_month:str=Query(...,alias="simulationMonth",pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$"),grid_area_release_id:UUID|None=Query(None,alias="gridAreaReleaseId")):
        return _legacy_consumer_disabled()
    @router.get("/api/v2/catalog/tou-plans/effective")
    async def tou_effective_v2(price_area_object_id:UUID=Query(...,alias="priceAreaObjectId"),simulation_month:str=Query(...,alias="simulationMonth",pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$"),country_code:str=Query(...,alias="countryCode",pattern=r"^[A-Z]{2}$"),scope_type:str=Query("GLOBAL",alias="scopeType",pattern=r"^(GLOBAL|OEM)$"),owner_oem_id:UUID|None=Query(None,alias="ownerOemId"),user_category:str|None=Query(None,alias="userCategory"),user_type:str|None=Query(None,alias="userType"),billing_mode:str|None=Query(None,alias="billingMode"),voltage_level:str|None=Query(None,alias="voltageLevel"),city:str|None=Query(None),projection:str=Query("legacy",pattern=r"^(legacy|business-1)$")):
        return project_response(await service.select_price_area_effective("tou-plans",str(price_area_object_id),simulation_month,country_code=country_code,scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id),user_category=user_category,user_type=user_type,billing_mode=billing_mode,voltage_level=voltage_level,city=city),projection)
    @router.get("/api/v2/catalog/tou-plans/effective-year")
    async def tou_effective_year_v2(price_area_object_id:UUID=Query(...,alias="priceAreaObjectId"),year:int=Query(...,ge=2023,le=9998),country_code:str=Query(...,alias="countryCode",pattern=r"^[A-Z]{2}$"),scope_type:str=Query("GLOBAL",alias="scopeType",pattern=r"^(GLOBAL|OEM)$"),owner_oem_id:UUID|None=Query(None,alias="ownerOemId"),user_category:str|None=Query(None,alias="userCategory"),user_type:str|None=Query(None,alias="userType"),billing_mode:str|None=Query(None,alias="billingMode"),voltage_level:str|None=Query(None,alias="voltageLevel"),city:str|None=Query(None),projection:str=Query("legacy",pattern=r"^(legacy|business-1)$"),include_records:bool=Query(False,alias="includeRecords")):
        if include_records:
            if any(value is not None for value in (user_category,user_type,billing_mode,voltage_level,city)):
                raise CatalogRuntimeError("SCHEMA_INVALID","Records are read without dimensions.",status_code=422)
            return project_response(await service.select_tou_effective_months(str(price_area_object_id),year,country_code=country_code,scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id)),projection)
        return project_response(await service.select_tou_effective_year(str(price_area_object_id),year,country_code=country_code,scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id),user_category=user_category,user_type=user_type,billing_mode=billing_mode,voltage_level=voltage_level,city=city),projection)
    @router.get("/api/v1/catalog/tou-plans/{release_id}")
    async def tou_detail(request: Request, response: Response, release_id: UUID,
                         projection: str = Query("legacy", pattern=r"^(legacy|business-1)$"),
                         public_notice_check: Literal["verify-v1"] | None = Query(None, alias="publicNotice")):
        if public_notice_check and projection != "business-1":
            return JSONResponse({"detail": "NOTICE_REQUIRES_BUSINESS_PROJECTION"}, status_code=422)
        detail = await service.get_consumer("tou-plans", str(release_id))
        projected = project_response(detail, projection)
        if public_notice_check:
            # The READ dependency resolves the actual country and scope. Never authorize
            # a locator from the query or from another read of a changed release.
            authorized = request.state.authorized_catalog_record
            if authorized != detail["record"]:
                return JSONResponse({"detail": "CATALOG_SOURCE_CHANGED"}, status_code=409,
                                    headers={"Cache-Control": "private, no-store"})
            notice = public_notice(authorized)
            response.headers["Cache-Control"] = "private, no-store"
            projected["publicNotice"] = (
                notice if notice and authorized["release"]["releaseId"] == str(release_id)
                and await service.record_country(authorized) == "CN" else None
            )
        return projected
    @router.get("/api/v1/catalog/proxy-tariffs",deprecated=True)
    async def tariff_list(response:Response,region_release_id:UUID|None=Query(None,alias="regionReleaseId"),grid_area_release_id:UUID|None=Query(None,alias="gridAreaReleaseId"),billing_period:str|None=Query(None,alias="billingPeriod",pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$"),user_category_code:str|None=Query(None,alias="userCategoryCode",pattern=r"^[A-Z][A-Z0-9_]{1,63}$"),voltage_level_code:str|None=Query(None,alias="voltageLevelCode",pattern=r"^[A-Z][A-Z0-9_]{1,63}$"),user_category:str|None=Query(None,alias="userCategory",min_length=1,max_length=128),voltage_level:str|None=Query(None,alias="voltageLevel",min_length=1,max_length=128)):
        return _legacy_consumer_disabled()
    @router.get("/api/v2/catalog/proxy-tariffs/effective")
    async def tariff_effective_v2(country_code:str=Query(...,alias="countryCode",pattern=r"^[A-Z]{2}$"),price_area_object_id:UUID=Query(...,alias="priceAreaObjectId"),billing_period:str=Query(...,alias="billingPeriod",pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$"),scope_type:str=Query("GLOBAL",alias="scopeType",pattern=r"^(GLOBAL|OEM)$"),owner_oem_id:UUID|None=Query(None,alias="ownerOemId"),user_category:str|None=Query(None,alias="userCategory"),user_type:str|None=Query(None,alias="userType"),city:str|None=Query(None),grid_zone:str|None=Query(None,alias="gridZone"),voltage_level:str|None=Query(None,alias="voltageLevel"),billing_mode:str|None=Query(None,alias="billingMode"),capacity_band:str|None=Query(None,alias="capacityBand"),price_component:str|None=Query(None,alias="priceComponent"),tax_included:bool|None=Query(None,alias="taxIncluded"),projection:str=Query("legacy",pattern=r"^(legacy|business-1)$")):
        return project_response(await service.select_price_area_effective("proxy-tariffs",str(price_area_object_id),billing_period,country_code=country_code,scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id),user_category=user_category,user_type=user_type,city=city,grid_zone=grid_zone,voltage_level=voltage_level,billing_mode=billing_mode,capacity_band=capacity_band,price_component=price_component,tax_included=tax_included),projection)
    @router.get("/api/v2/catalog/proxy-tariffs/effective-year")
    async def tariff_effective_year_v2(country_code:str=Query(...,alias="countryCode",pattern=r"^[A-Z]{2}$"),price_area_object_id:UUID=Query(...,alias="priceAreaObjectId"),year:int=Query(...,ge=2023,le=9998),scope_type:str=Query("GLOBAL",alias="scopeType",pattern=r"^(GLOBAL|OEM)$"),owner_oem_id:UUID|None=Query(None,alias="ownerOemId"),user_category:str|None=Query(None,alias="userCategory"),user_type:str|None=Query(None,alias="userType"),city:str|None=Query(None),grid_zone:str|None=Query(None,alias="gridZone"),voltage_level:str|None=Query(None,alias="voltageLevel"),billing_mode:str|None=Query(None,alias="billingMode"),capacity_band:str|None=Query(None,alias="capacityBand"),price_component:str|None=Query(None,alias="priceComponent"),tax_included:bool|None=Query(None,alias="taxIncluded"),projection:str=Query("legacy",pattern=r"^(legacy|business-1)$")):
        """The answers of the twelve months of `effective`, for a project that uses the whole year."""
        months=[]
        for month in range(1,13):
            months.append(await service.select_price_area_effective("proxy-tariffs",str(price_area_object_id),f"{year:04d}-{month:02d}",country_code=country_code,scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id),user_category=user_category,user_type=user_type,city=city,grid_zone=grid_zone,voltage_level=voltage_level,billing_mode=billing_mode,capacity_band=capacity_band,price_component=price_component,tax_included=tax_included))
        return project_response({"countryCode":country_code,"priceAreaObjectId":str(price_area_object_id),"year":year,"months":months},projection)
    @router.get("/api/v2/catalog/proxy-tariffs/current")
    async def tariff_current_v2(
        country_code:str=Query(...,alias="countryCode",pattern=r"^[A-Z]{2}$"),
        price_area_object_id:UUID=Query(...,alias="priceAreaObjectId"),
        business_month:str|None=Query(None,alias="businessMonth",pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$"),
        year:int|None=Query(None,ge=1,le=9998),
        latest_valid_month:bool=Query(False,alias="latestValidMonth"),
        scope_type:str=Query("GLOBAL",alias="scopeType",pattern=r"^(GLOBAL|OEM)$"),
        owner_oem_id:UUID|None=Query(None,alias="ownerOemId"),
        user_category:str|None=Query(None,alias="userCategory"),user_type:str|None=Query(None,alias="userType"),
        voltage_level:str|None=Query(None,alias="voltageLevel"),billing_mode:str|None=Query(None,alias="billingMode"),
        price_component:str|None=Query(None,alias="priceComponent"),tax_included:bool|None=Query(None,alias="taxIncluded"),
        projection:str=Query("business-1",pattern=r"^business-1$"),
    ):
        return project_response(await service.read_current_tariff_range(
            str(price_area_object_id),country_code=country_code,business_month=business_month,year=year,latest_valid_month=latest_valid_month,
            scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id),
            user_category=user_category,user_type=user_type,voltage_level=voltage_level,billing_mode=billing_mode,
            price_component=price_component,tax_included=tax_included),projection)
    @router.get('/api/v2/catalog/retail-tou-tariffs/current')
    async def retail_current_v2(
        country_code:str=Query(...,alias='countryCode',pattern=r'^[A-Z]{2}$'),
        price_area_object_id:UUID=Query(...,alias='priceAreaObjectId'),
        business_month:str|None=Query(None,alias='businessMonth',pattern=r'^[0-9]{4}-(0[1-9]|1[0-2])$'),
        year:int|None=Query(None,ge=1,le=9998),
        scope_type:str=Query('GLOBAL',alias='scopeType',pattern=r'^(GLOBAL|OEM)$'),owner_oem_id:UUID|None=Query(None,alias='ownerOemId'),
        use_purpose:str|None=Query(None,alias='usePurpose',pattern=r'^[A-Z][A-Z0-9_]{1,63}$'),
        voltage_band:str|None=Query(None,alias='voltageBand',pattern=r'^[A-Z][A-Z0-9_]{1,63}$'),
        projection:str=Query('business-1',pattern=r'^business-1$'),
    ):
        return project_response(await service.read_current_tariff_range(str(price_area_object_id),country_code=country_code,
            business_month=business_month,year=year,scope_type=scope_type,owner_oem_id=None if owner_oem_id is None else str(owner_oem_id),
            catalog_type='retail-tou-tariffs',use_purpose=use_purpose,voltage_band=voltage_band),projection)
    @router.get("/api/v1/catalog/proxy-tariffs/{release_id}")
    async def tariff_detail(release_id:UUID,projection:str=Query("legacy",pattern=r"^(legacy|business-1)$")): return project_response(await service.get_consumer("proxy-tariffs",str(release_id)),projection)
    @router.get("/api/v2/catalog/retail-tou-tariffs/residential/effective")
    async def residential_effective(country_code: str=Query(...,alias="countryCode"), price_area_object_id: UUID=Query(...,alias="priceAreaObjectId"), business_month: str|None=Query(None,alias="businessMonth"), business_months: list[str]|None=Query(None,alias="businessMonths",max_length=12), scheme_code: str|None=Query(None,alias="schemeCode"), voltage_kv: str=Query(...,alias="voltageKv"), region_object_id: UUID|None=Query(None,alias="regionObjectId"), time_of_use: bool=Query(False,alias="timeOfUse"),projection:str=Query("legacy",pattern=r"^(legacy|business-1)$")):
        if (business_month is None)==(business_months is None):
            raise CatalogRuntimeError('SCHEMA_INVALID','Choose one month or a bounded month list.',status_code=422)
        if business_months is not None:
            return project_response(await service.select_residential_months(country_code=country_code,price_area_object_id=str(price_area_object_id),business_months=business_months,scheme_code=scheme_code,voltage_kv=voltage_kv,region_object_id=None if region_object_id is None else str(region_object_id),time_of_use=time_of_use),projection)
        result=project_response(await service.select_residential_effective(country_code=country_code,price_area_object_id=str(price_area_object_id),business_month=business_month,scheme_code=scheme_code,voltage_kv=voltage_kv,region_object_id=None if region_object_id is None else str(region_object_id),time_of_use=time_of_use),projection)
        if projection=='business-1':
            result.update(countryCode=country_code,priceAreaObjectId=str(price_area_object_id),billingPeriod=business_month)
        return result

    @router.get("/api/v1/catalog/retail-tou-tariffs/effective")
    async def retail_tou_effective(country_code:str=Query(...,alias="countryCode",pattern=r"^[A-Z]{2}$"),price_area_object_id:UUID=Query(...,alias="priceAreaObjectId"),billing_period:str=Query(...,alias="billingPeriod",pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$"),use_purpose:str=Query(...,alias="usePurpose"),voltage_band:str=Query(...,alias="voltageBand"),projection:str=Query("legacy",pattern=r"^(legacy|business-1)$")):
        return project_response(await service.select_retail_tou_effective(country_code=country_code,price_area_object_id=str(price_area_object_id),billing_period=billing_period,use_purpose=use_purpose,voltage_band=voltage_band),projection)
    @router.get("/api/v1/catalog/retail-tou-tariffs/{release_id}")
    async def retail_tou_detail(release_id:UUID,projection:str=Query("legacy",pattern=r"^(legacy|business-1)$")):
        return project_response(await service.get_consumer("retail-tou-tariffs",str(release_id)),projection)
    return router


async def catalog_runtime_error_handler(request:Request,error:CatalogRuntimeError)->JSONResponse:
    details=[{"code":issue.code,"message":issue.message,"fieldPath":issue.field_path} for issue in error.issues]
    content={"contractVersion":"1.0.0","code":error.code,"message":error.message,"details":details}
    if details: content["fieldPath"]=details[0]["fieldPath"]
    return JSONResponse(status_code=error.status_code,content=content)


async def catalog_request_validation_error_handler(request:Request,error:RequestValidationError)->JSONResponse:
    details=[]
    for item in error.errors():
        location=[str(part) for part in item.get("loc",()) if part not in ("body","path","query","header")]
        details.append({"code":"SCHEMA_INVALID","message":item["msg"],"fieldPath":"/"+"/".join(location) if location else "/"})
    return JSONResponse(status_code=422,content={"contractVersion":"1.0.0","code":"SCHEMA_INVALID","message":"Request validation failed.","fieldPath":details[0]["fieldPath"] if details else "/","details":details})
