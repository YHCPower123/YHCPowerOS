"""SYNTHETIC V22 replacement facts in owned PG; never uses a real database."""
import asyncio
import os
from uuid import UUID,uuid4

import httpx
import pytest

from test_catalog_scoped_read import app_for
from test_catalog_scoped_read_postgres import owned_database
from test_residential_import_postgres import seed_snapshot
from test_geo_review_repair import legacy_service,resolve,uid
from yhcpower_platform.catalog_runtime.monthly_catalog import _legacy_binding_shadows
from yhcpower_platform.catalog_runtime.models import CatalogRuntimeError
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService

pytestmark=pytest.mark.skipif(os.environ.get('YHC_RESIDENTIAL_IMPORT_PG')!='1',reason='owned PG opt-in')

def test_light_geo_keeps_v22_shadow_proof_and_full_query_semantics(owned_database):
    async def run():
        import asyncpg
        owner=await asyncpg.connect(owned_database)
        try:
            rows=await (await legacy_service()).repository.list('geo-grid')
            for row in rows:
                for source in row['release']['sourceRefs']:source['sourceId']=str(uuid4())
            await seed_snapshot(owner,{'geo':{
                'adminRegions':[r for r in rows if r['release']['categoryCode']=='ADMIN_REGION'],
                'priceAreas':[r for r in rows if r['release']['categoryCode']=='PRICE_AREA'],
                'regionPriceAreaBindings':[r for r in rows if r['release']['categoryCode']=='REGION_PRICE_AREA_BINDING'],
            }})
            repo=PostgresCatalogRepository(owned_database.replace('postgresql://postgres@','postgresql://yhcpower_runtime@'))
            before=await repo.list('geo-grid')
            full=await repo.read_geo_snapshot()
            light=await repo.read_geo_snapshot(country_code='CN',selection_only=True)
            expected_shadows=_legacy_binding_shadows(full.records)
            assert len(expected_shadows)==6
            expected_service=CatalogService(full)
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app_for(repo)),base_url='http://test') as client:
                for month in ('2026-01','2026-07','2026-08','2026-12'):
                    expected=await expected_service.list_published_geo_options('CN',month+'-01T00:00:00Z',business_month=month)
                    response=await client.get('/api/v2/catalog/geo-grid/options',params={'countryCode':'CN','businessMonth':month})
                    assert response.status_code==200,response.text
                    assert response.json()=={'contractVersion':'2.0.0',**expected}
                    assert 'approved-v22:' not in response.text and 'sourceRefs' not in response.text
                for country in ('CN','VN'):
                    response=await client.get('/api/v2/catalog/geo-grid/options',params={'countryCode':country})
                    expected=await expected_service.list_published_geo_options(country,'0001-01-01T00:00:00Z',metadata_only=True)
                    assert response.json()=={'contractVersion':'2.0.0',**expected}
            # All six proofs survive internally; unrelated source rows do not.
            assert _legacy_binding_shadows(light.records)==expected_shadows
            assert {r['release']['releaseId'] for r in light.records if r['release']['sourceRefs']}==expected_shadows
            months=[f'2026-{m:02}' for m in range(1,13)]
            for city in range(30,36):
                expected=[{'businessMonth':m,**await resolve(expected_service,city=city,month=m)} for m in months]
                actual=await CatalogService(repo).resolve_price_area_months(months,country_code='CN',province_object_id=uid(2),city_object_id=uid(city),county_object_id=None,grid_area_object_id=None)
                assert actual=={'countryCode':'CN','months':expected}
                assert [r['priceAreaObjectId'] for r in actual['months']]==[uid(11)]*7+[uid(13)]*5
            assert await repo.list('geo-grid')==before
            shadow=next(r for r in before if r['release']['releaseId'] in expected_shadows and r['data']['regionObjectId']==uid(30))
            source=shadow['release']['sourceRefs'][0]
            for column,field,bad in (('source_type_code','sourceTypeCode','SYNTHETIC_SOURCE'),
                    ('source_version','version','V22_OTHER'),('sha256','sha256','0'*64),
                    ('locator','locator','approved-v22:binding-shadow:forged')):
                # Mutate only this disposable fixture to prove that corrupt
                # evidence is still rejected, never silently hidden as a shadow.
                await owner.execute('ALTER TABLE catalog_release_source DISABLE TRIGGER USER')
                await owner.execute(f'UPDATE catalog_release_source SET {column}=$1 WHERE source_id=$2',bad,UUID(source['sourceId']))
                await owner.execute('ALTER TABLE catalog_release_source ENABLE TRIGGER USER')
                for snapshot in (await repo.read_geo_snapshot(),await repo.read_geo_snapshot(country_code='CN',selection_only=True)):
                    assert len(_legacy_binding_shadows(snapshot.records))==5
                    with pytest.raises(CatalogRuntimeError) as error:
                        await CatalogService(snapshot).list_published_geo_options('CN','2026-01-01T00:00:00Z',business_month='2026-01')
                    assert error.value.code=='FORMAL_MONTH_UNNORMALIZED'
                assert (await resolve(CatalogService(repo),province=5,month='2026-01'))['status']=='RESOLVED'
                await owner.execute('ALTER TABLE catalog_release_source DISABLE TRIGGER USER')
                await owner.execute(f'UPDATE catalog_release_source SET {column}=$1 WHERE source_id=$2',source[field],UUID(source['sourceId']))
                await owner.execute('ALTER TABLE catalog_release_source ENABLE TRIGGER USER')
            assert await repo.list('geo-grid')==before
        finally:await owner.close()
    asyncio.run(run())
