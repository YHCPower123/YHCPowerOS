"""Catalog-only authorization expectations; no wallet/model execution."""
import json
from pathlib import Path

import pytest

FIXTURE = json.loads((Path(__file__).resolve().parents[3] / 'tests/fixtures/catalog-access-behavior.json').read_text())

@pytest.mark.parametrize('case', FIXTURE['cases'], ids=lambda case: case['caseId'])
def test_shared_access_fixture(case):
    from yhcpower_platform import catalog_access
    result = catalog_access.authorize_catalog_access(case['input']['context'], case['input']['request'], allow_test=True)
    assert result == case['expected']['decision']

def test_test_grants_cannot_authorize_commercial_runtime():
    from yhcpower_platform import catalog_access
    case = FIXTURE['cases'][0]
    result = catalog_access.authorize_catalog_access(case['input']['context'], case['input']['request'])
    assert result['allowed'] is False
    assert result['reason'] == 'UNTRUSTED_CONTEXT'

def test_classification_routes_fail_closed_without_trusted_adapter():
    import asyncio
    import httpx
    from yhcpower_platform.main import create_app
    from yhcpower_platform.settings import Settings
    async def run():
        app = create_app(settings=Settings(environment='dev', version_manifest_path=Path('/tmp/SYNTHETIC-unused-manifest.json')))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
            response = await client.get('/api/v2/catalog/geo-grid/options', params={'countryCode':'CN','effectiveAt':'2031-07-01T00:00:00Z'},headers={'X-YHCPower-Actor-Id':'00000000-0000-4000-8000-000000000001'})
            assert response.status_code == 503
            assert response.json()['detail'] == 'CATALOG_AUTH_NOT_CONFIGURED'
    asyncio.run(run())

@pytest.mark.parametrize('path,extra', [
    ('/api/v2/catalog/geo-grid/options', {'effectiveAt':'2031-07-01T00:00:00Z'}),
    ('/api/v1/catalog/retail-tou-tariffs/effective', {'priceAreaObjectId':'00000000-0000-4000-8000-000000000003', 'billingPeriod':'2031-07','usePurpose':'PRODUCTION','voltageBand':'LT_6_KV'}),
])
def test_oem_grant_cannot_relabel_global_only_endpoint(path, extra):
    import asyncio
    from copy import deepcopy
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    import httpx
    from fastapi import FastAPI
    from yhcpower_platform.catalog_access import CatalogAccessGate
    from yhcpower_platform.catalog_runtime.routes import create_catalog_router
    context = deepcopy(FIXTURE['cases'][0]['input']['context'])
    owner = '00000000-0000-4000-8000-000000000002'
    context['subject']['organization'] = {'contractVersion':'1.0.0','oemId':owner}
    context['grants'] = [{'grantRef':'TEST:OEM-only','countryCodes':['VN'],
        'featureCodes':['GEO_GRID','RETAIL_TOU_TARIFF'],'operations':['READ'],
        'scope':{'scopeType':'OEM','ownerOemId':owner}}]
    service = SimpleNamespace(repository=SimpleNamespace(get_price_area_countries=AsyncMock(return_value={extra.get('priceAreaObjectId'):'VN'})),
        list_published_geo_options=AsyncMock(return_value={'countries':[]}),
        select_retail_tou_effective=AsyncMock(return_value={'record':'GLOBAL sentinel'}))
    async def run():
        app=FastAPI()
        app.include_router(create_catalog_router(service, access_gate=CatalogAccessGate(lambda _:context,allow_test=True)))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            response=await client.get(path,params={'countryCode':'VN','scopeType':'OEM','ownerOemId':owner,**extra})
            assert response.status_code == 403
            assert response.json()['detail'] == 'DENIED_COUNTRY'
        service.list_published_geo_options.assert_not_awaited()
        service.select_retail_tou_effective.assert_not_awaited()
    asyncio.run(run())


def test_free_country_read_permission_cannot_authorize_month_range_maintenance():
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    import httpx
    from fastapi import FastAPI
    from yhcpower_platform.catalog_access import CatalogAccessGate
    from yhcpower_platform.catalog_runtime.routes import create_catalog_router
    context=FIXTURE['cases'][0]['input']['context']
    service=SimpleNamespace(preview_month_range=AsyncMock(return_value={'fingerprint':'unauthorized'}))
    async def run():
        app=FastAPI();app.include_router(create_catalog_router(service,access_gate=CatalogAccessGate(lambda _:context,allow_test=True)))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            response=await client.post('/api/v2/admin/catalog/tou-plans/month-range/preview',headers={'X-YHCPower-Actor-Id':'00000000-0000-4000-8000-000000000001'},json={'range':{'countryCode':'CN','month':'2031-07','scopeType':'GLOBAL','ownerOemId':None,'priceAreaObjectIds':[],'dimensions':{}},'operation':'UPDATE'})
            assert response.status_code==403
            assert response.json()['detail']=='DENIED_OPERATION'
        service.preview_month_range.assert_not_awaited()
    asyncio.run(run())

def test_current_proxy_selector_requires_explicit_country_even_for_known_area():
    import asyncio
    import httpx
    from yhcpower_platform.main import create_app
    from yhcpower_platform.settings import Settings
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    area='00000000-0000-4000-8000-000000000003'
    repository=InMemoryCatalogRepository()
    repository._price_area_countries[area]='CN'
    context=FIXTURE['cases'][0]['input']['context']
    async def run():
        app=create_app(settings=Settings(environment='dev',version_manifest_path=Path('/tmp/SYNTHETIC-unused.json')),
            catalog_repository=repository,catalog_access_provider=lambda _:context,catalog_access_test_mode=True)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            response=await client.get('/api/v2/catalog/proxy-tariffs/effective',params={'priceAreaObjectId':area,'billingPeriod':'2031-07'})
            assert response.status_code==422
    asyncio.run(run())

@pytest.mark.parametrize('method,path,body',[
    ('GET','/api/v1/admin/catalog-import/batches',None),
    ('GET','/api/v1/admin/catalog-import/candidates',None),
    ('GET','/api/v1/admin/catalog-import/summary',None),
    ('GET','/api/v1/admin/catalog-import/ui-snapshot?catalogType=geo-grid',None),
    ('GET','/api/v1/admin/catalog-import/regions',None),
    ('GET','/api/v1/admin/catalog-import/region-groups',None),
    ('POST','/api/v1/admin/catalog-import/batches',{}),
    ('POST','/api/v1/admin/catalog-import/batches/00000000-0000-4000-8000-000000000001/rollback',{}),
    ('GET','/api/v1/admin/catalog-import/candidates/00000000-0000-4000-8000-000000000001/v5-tariff-choices',None),
    ('POST','/api/v1/admin/catalog-import/candidates/00000000-0000-4000-8000-000000000001/v5-tariff-choices/publish',{}),
    ('GET','/api/v2/admin/catalog/proxy-tariffs/v22/00000000-0000-4000-8000-000000000001',None),
    ('POST','/api/v2/admin/catalog/proxy-tariffs/v22/00000000-0000-4000-8000-000000000001/draft',{}),
])
def test_unscoped_legacy_routes_never_bypass_catalog_gate(method,path,body):
    import asyncio
    import httpx
    from fastapi import FastAPI
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from yhcpower_platform.catalog_import.routes import create_catalog_import_router
    from yhcpower_platform.catalog_runtime.v22_review import create_v22_tariff_revision_router
    from yhcpower_platform.catalog_import.tariff_v5_decisions import create_v5_tariff_decision_router
    async def run():
        service=SimpleNamespace(**{name:AsyncMock(return_value={'secret':'must not leak'}) for name in
          ['list_batches','list_candidates','summary','ui_snapshot','list_regions','list_region_groups','apply','rollback','get','choices','publish','create_draft']})
        app=FastAPI();app.include_router(create_catalog_import_router(service))
        app.include_router(create_v22_tariff_revision_router(service));app.include_router(create_v5_tariff_decision_router(service))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            response=await client.request(method,path,json=body,headers={'X-YHCPower-Actor-Id':'00000000-0000-4000-8000-000000000001'})
            assert response.status_code==503
            assert response.json()['detail']=='CATALOG_AUTH_NOT_CONFIGURED'
        for method_mock in vars(service).values():method_mock.assert_not_awaited()
    asyncio.run(run())

@pytest.mark.parametrize('method,path,body',[
    ('GET','/api/v1/admin/catalog/geo-grid',None),
    ('POST','/api/v1/admin/catalog/geo-grid',{}),
    ('GET','/api/v2/admin/catalog/geo-grid/province-price-area-baseline/preview',None),
    ('POST','/api/v1/admin/catalog/tou-plans/00000000-0000-4000-8000-000000000003/publish',None),
])
def test_free_edition_never_grants_legacy_maintenance(method,path,body):
    import asyncio
    import httpx
    from yhcpower_platform.main import create_app
    from yhcpower_platform.settings import Settings
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    async def run():
        app=create_app(settings=Settings(environment='dev',version_manifest_path=Path('/tmp/SYNTHETIC-unused.json')),
            catalog_repository=InMemoryCatalogRepository(),catalog_access_provider=lambda _:FIXTURE['cases'][0]['input']['context'],catalog_access_test_mode=True)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            response=await client.request(method,path,json=body,headers={'X-YHCPower-Actor-Id':'00000000-0000-4000-8000-000000000001'})
            assert response.status_code==403
    asyncio.run(run())

def test_oem_maintenance_grant_cannot_relabel_global_tariff_year():
    import asyncio
    from copy import deepcopy
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    import httpx
    from fastapi import FastAPI
    from yhcpower_platform.catalog_access import CatalogAccessGate
    from yhcpower_platform.catalog_runtime.routes import create_catalog_router
    context=deepcopy(FIXTURE['cases'][0]['input']['context'])
    owner='00000000-0000-4000-8000-000000000002';area='00000000-0000-4000-8000-000000000003'
    context['subject']['organization']={'contractVersion':'1.0.0','oemId':owner}
    context['grants']=[{'grantRef':'TEST:OEM-maintainer','countryCodes':['VN'],'featureCodes':['PROXY_TARIFF'],
        'operations':['MAINTAIN'],'scope':{'scopeType':'OEM','ownerOemId':owner}}]
    service=SimpleNamespace(repository=SimpleNamespace(get_price_area_countries=AsyncMock(return_value={area:'VN'})),list_published_tariff_year=AsyncMock(return_value={'secret':'GLOBAL prices'}))
    async def run():
        app=FastAPI();app.include_router(create_catalog_router(service,access_gate=CatalogAccessGate(lambda _:context,allow_test=True)))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            response=await client.get('/api/v2/admin/catalog/proxy-tariffs/published-year',params={'priceAreaObjectId':area,'year':2031,'countryCode':'VN','scopeType':'OEM','ownerOemId':owner},headers={'X-YHCPower-Actor-Id':owner})
            assert response.status_code==403
        service.list_published_tariff_year.assert_not_awaited()
    asyncio.run(run())

@pytest.mark.parametrize('environment,test_mode',[('dev',False),('production',True)])
def test_disabled_test_context_never_reopens_admin_or_legacy(environment,test_mode):
    import asyncio
    import httpx
    from copy import deepcopy
    from yhcpower_platform.main import create_app
    from yhcpower_platform.settings import Settings
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    context=deepcopy(FIXTURE['cases'][0]['input']['context'])
    context['grants']=[{'grantRef':'TEST:disabled','countryCodes':['CN'],'featureCodes':['GEO_GRID'],
        'operations':['MAINTAIN'],'scope':{'scopeType':'GLOBAL','ownerOemId':None}}]
    async def run():
        app=create_app(settings=Settings(environment=environment,version_manifest_path=Path('/tmp/SYNTHETIC-unused.json')),
            catalog_repository=InMemoryCatalogRepository(),catalog_access_provider=lambda _:context,catalog_access_test_mode=test_mode)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            headers={'X-YHCPower-Actor-Id':'00000000-0000-4000-8000-000000000001'}
            current=await client.get('/api/v1/admin/catalog/geo-grid',headers=headers)
            assert current.status_code==403
            legacy=await client.get('/api/v1/admin/catalog-import/ui-snapshot?catalogType=geo-grid',headers=headers)
            assert legacy.status_code==503 and legacy.json()['detail']=='CATALOG_LEGACY_SCOPE_NOT_READY'
            absent=await client.get('/api/v2/admin/catalog/proxy-tariffs/v22/00000000-0000-4000-8000-000000000001',headers=headers)
            assert absent.status_code==404  # No DB configuration cannot mount an unguarded fallback.
    asyncio.run(run())
