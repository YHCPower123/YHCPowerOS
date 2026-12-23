"""Synthetic reproduction of the six verified legacy V22 shadow relationships."""
import asyncio
import os
import time
from copy import deepcopy
from uuid import NAMESPACE_URL, uuid5

import pytest

from test_country_catalog import record, seeded_service, uid
from yhcpower_platform.catalog_runtime.models import CatalogRuntimeError

WORKBOOK = '82e53ee04c2b9de735258bf883e2ae458af3ad2a3e6ff29126911433aa1ec8d5'
CITIES = ['CN_C_4401', 'CN_C_4404', 'CN_C_4406', 'CN_C_4407', 'CN_C_4419', 'CN_C_4420']


def test_annual_resolution_evaluates_each_effective_interval_once(monkeypatch):
    from yhcpower_platform.catalog_runtime.service import CatalogService
    async def run():
        service = await legacy_service()
        months = [f'2026-{m:02}' for m in range(1, 13)]
        expected = [{'businessMonth': m, **await resolve(service, city=30, month=m)} for m in months]
        before = await service.repository.list('geo-grid')
        original = CatalogService.list_published_geo_options
        calls = []
        async def counted(self, *args, **kwargs):
            calls.append(kwargs['business_month'])
            return await original(self, *args, **kwargs)
        monkeypatch.setattr(CatalogService, 'list_published_geo_options', counted)
        result = await service.resolve_price_area_months(months, country_code='CN', province_object_id=uid(2),
            city_object_id=uid(30), county_object_id=None, grid_area_object_id=None)
        assert result['months'] == expected
        assert await service.repository.list('geo-grid') == before
        assert calls == ['2026-01', '2026-08']
    asyncio.run(run())


@pytest.mark.parametrize('boundary', ['region_start', 'region_end', 'region_stop', 'area_start',
    'area_end', 'area_stop', 'binding_stop', 'partial_month_gap', 'new_region_version', 'unrelated_invalid'])
def test_batch_keeps_every_month_boundary_and_requested_order(boundary):
    async def run():
        service = await legacy_service()
        repo = service.repository
        if boundary.startswith(('region_', 'area_')) and boundary != 'new_region_version':
            target = repo._records[uid(130 if boundary.startswith('region_') else 111)][1]
            field = {'start': 'businessMonth', 'end': 'businessEndMonth', 'stop': 'stoppedFromMonth'}[boundary.split('_')[1]]
            target['release'][field] = '2026-04'
        elif boundary == 'binding_stop':
            repo._records[uid(150)][1]['release']['stoppedFromMonth'] = '2026-10'
        elif boundary == 'partial_month_gap':
            repo._geo_absences.append(dict(absenceId=uid(777), categoryCode='ADMIN_REGION',
                scopeType='GLOBAL', ownerOemId=None, regionCode='CN_C_4401', reason='STOPPED',
                validFrom='2026-03-15T12:00:00.001Z', validTo='2026-05-01T00:00:00Z'))
        elif boundary == 'new_region_version':
            row = deepcopy(repo._records[uid(130)][1])
            row['release'].update(releaseId=uid(430), version=2, businessMonth='2026-04')
            await repo.save('geo-grid', row)
        else:
            # Unrelated invalid metadata must only disable reuse, never add a
            # new validation failure outside the selected country/path.
            row = record('REGION_RESOURCE_BINDING', 990, 991, {})
            row['release'].update(scopeType='OEM', ownerOemId=uid(999), validFrom='SYNTHETIC_INVALID')
            repo._records[uid(991)] = ('geo-grid', row)
        months = ['2026-12', '2026-01', '2026-03', '2026-04', '2026-05', '2026-07', '2026-08', '2026-10']
        expected = [{'businessMonth': m, **await resolve(service, city=30, month=m)} for m in months]
        result = await service.resolve_price_area_months(months, country_code='CN', province_object_id=uid(2),
            city_object_id=uid(30), county_object_id=None, grid_area_object_id=None)
        assert result == {'countryCode': 'CN', 'months': expected}
    asyncio.run(run())


@pytest.mark.skipif(os.environ.get('YHC_GEO_REVIEW_PERF')!='1', reason='Owned fixed-size CPU benchmark opt-in')
def test_annual_resolution_cpu_budget_preserves_months_and_input_records():
    from yhcpower_platform.catalog_runtime.service import CatalogService
    async def run():
        service=await legacy_service()
        for i in range(3771-len(service.repository._records)):
            row=record('ADMIN_REGION',50000+i,60000+i,dict(regionCode=f'SYNTHETIC_{i}',
                displayName=f'SYNTHETIC district {i}',level='COUNTY',parentRegionReleaseId=uid(130),active=True))
            service.repository._records[row['release']['releaseId']]=('geo-grid',row)
        snapshot=await service.repository.read_geo_snapshot()
        before=deepcopy(snapshot.records)
        reader=CatalogService(snapshot)
        started=time.process_time()
        results=[await resolve(reader,city=30,month=f'2026-{month:02}') for month in range(1,13)]
        elapsed=time.process_time()-started
        print(f'SYNTHETIC 3771 records / 12 months CPU: {elapsed:.6f}s')
        assert [r['priceAreaObjectId'] for r in results]==[uid(11)]*7+[uid(13)]*5
        assert snapshot.records==before
        # A fixed local CPU budget, not a browser/network latency promise.
        assert elapsed < .75
    asyncio.run(run())


async def legacy_service():
    service = await seeded_service()
    repo = service.repository
    await repo.save('geo-grid', record('ADMIN_REGION', 5, 105, dict(regionCode='CN_P_32',
        displayName='SYNTHETIC 江苏', level='PROVINCE', parentRegionReleaseId=uid(101), active=True)))
    await repo.save('geo-grid', record('REGION_PRICE_AREA_BINDING', 23, 123,
        dict(regionObjectId=uid(5), gridAreaObjectId=None, priceAreaObjectId=uid(11),
             coverageType='PROVINCE_DEFAULT', isDefault=True), schema_version='2.0.0'))
    await repo.save('geo-grid', record('PRICE_AREA', 13, 113, dict(priceAreaCode='SYNTHETIC_NEW', displayName='合成新价区')))
    for index, code in enumerate(CITIES):
        await repo.save('geo-grid', record('ADMIN_REGION', 30+index, 130+index, dict(regionCode=code,
            displayName='SYNTHETIC '+code, level='CITY', parentRegionReleaseId=uid(102), active=True)))
        payload = dict(regionObjectId=uid(30+index), gridAreaObjectId=None,
                       priceAreaObjectId=uid(11), coverageType='COMBINATION', isDefault=False)
        old = record('REGION_PRICE_AREA_BINDING', 40+index, 140+index, payload,
                     schema_version='2.0.0', business_month='2023-01')
        old['release']['businessEndMonth'] = '2026-08'
        await repo.save('geo-grid', old)
        shadow = record('REGION_PRICE_AREA_BINDING', 40+index, 240+index, deepcopy(payload),
                        version=2, status='INACTIVE', schema_version='2.0.0', business_month='2026-08')
        identity = f"{'江门市' if code == 'CN_C_4407' else '珠三角五市'}:{code}:2026-08"
        shadow['release']['releaseId'] = str(uuid5(NAMESPACE_URL, f'yhcpower:V22-20260927:{WORKBOOK}:binding-shadow:{identity}'))
        shadow['release']['sourceRefs'] = [dict(sourceId=uid(700+index), sourceTypeCode='APPROVED_V22_WORKBOOK_ROW',
            locator='approved-v22:binding-shadow:'+identity, version='V22-20260927', sha256=WORKBOOK)]
        await repo.save('geo-grid', shadow)
        await repo.save('geo-grid', record('REGION_PRICE_AREA_BINDING', 50+index, 150+index,
            {**payload, 'priceAreaObjectId':uid(13)}, schema_version='2.0.0', business_month='2026-08'))
    return service


async def resolve(service, country='CN', province=2, city=None, month='2026-08'):
    return await service.resolve_price_area(country_code=country, province_object_id=uid(province),
        city_object_id=None if city is None else uid(city), county_object_id=None, grid_area_object_id=None,
        effective_at=month+'-01T00:00:00Z', business_month=month)


def test_six_verified_shadows_preserve_july_and_select_august_without_mutation():
    async def run():
        service = await legacy_service()
        before = await service.repository.list('geo-grid')
        for index in range(6):
            july = await resolve(service, city=30+index, month='2026-07')
            august = await resolve(service, city=30+index)
            assert july['status'] == august['status'] == 'RESOLVED'
            assert july['priceAreaObjectId'] == uid(11)
            assert august['priceAreaObjectId'] == uid(13)
        assert (await resolve(service, province=5))['status'] == 'RESOLVED'
        assert (await resolve(service, 'VN', 4))['priceAreaObjectId'] == uid(12)
        assert await service.repository.list('geo-grid') == before
    asyncio.run(run())


@pytest.mark.parametrize('changed_field', ['parentRegionReleaseId', 'regionCode'])
def test_unpublished_region_identity_does_not_change_formal_month_or_batch(changed_field):
    async def run():
        service = await legacy_service()
        expected = [await resolve(service, city=30, month=m) for m in ['2026-07', '2026-08']]
        draft = deepcopy(service.repository._records[uid(130)][1])
        draft['release'].update(releaseId=uid(330), version=2, status='DRAFT')
        draft['data'][changed_field] = uid(104) if changed_field == 'parentRegionReleaseId' else 'SYNTHETIC_DRAFT_CODE'
        await service.repository.save('geo-grid', draft)
        assert [await resolve(service, city=30, month=m) for m in ['2026-07', '2026-08']] == expected
        batch = await service.resolve_price_area_months(['2026-07', '2026-08'], country_code='CN',
            province_object_id=uid(2), city_object_id=uid(30), county_object_id=None, grid_area_object_id=None)
        assert [r['priceAreaObjectId'] for r in batch['months']] == [uid(11), uid(13)]
    asyncio.run(run())


def test_null_shadow_predecessor_month_retains_structured_formal_error():
    async def run():
        service = await legacy_service()
        service.repository._records[uid(140)][1]['release']['businessMonth'] = None
        with pytest.raises(CatalogRuntimeError) as error:
            await resolve(service, city=30)
        assert error.value.code == 'FORMAL_MONTH_UNNORMALIZED'
    asyncio.run(run())


@pytest.mark.parametrize('corruption', ['source', 'boundary', 'payload', 'identity'])
def test_unproven_shadow_still_fails_in_its_scope_only(corruption):
    async def run():
        service = await legacy_service()
        rows = await service.repository.list('geo-grid')
        shadow = next(r for r in rows if r['release']['status']=='INACTIVE')
        if corruption == 'source': shadow['release']['sourceRefs'][0]['locator'] = 'synthetic://unknown'
        elif corruption == 'identity': shadow['release']['releaseId'] = uid(9999)
        elif corruption == 'payload': shadow['data']['isDefault'] = True
        else:
            old = next(r for r in rows if r['release']['objectId']==shadow['release']['objectId'] and r['release']['version']==1)
            old['release']['businessEndMonth'] = None
            service.repository._records[old['release']['releaseId']] = ('geo-grid', old)
        # Replace the synthetic fixture directly, never normalize or mutate production data.
        service.repository._records.pop(next(k for k,v in service.repository._records.items()
            if v[1]['release']['objectId']==shadow['release']['objectId'] and v[1]['release']['version']==2))
        await service.repository.save('geo-grid', shadow)
        with pytest.raises(CatalogRuntimeError) as error:
            await resolve(service, city=30)
        assert error.value.code == 'FORMAL_MONTH_UNNORMALIZED'
        assert (await resolve(service, province=5))['status'] == 'RESOLVED'
        assert (await resolve(service, 'VN', 4))['status'] == 'RESOLVED'
    asyncio.run(run())


def test_batch_v2_uses_one_fresh_snapshot_and_keeps_month_boundaries(tmp_path):
    import httpx
    from test_country_catalog import create_app, Settings
    async def run():
        service = await legacy_service()
        repo = service.repository
        reads = 0
        original = repo.list
        async def counted(kind):
            nonlocal reads
            reads += 1
            return await original(kind)
        repo.list = counted
        app = create_app(settings=Settings(environment='dev',version_manifest_path=tmp_path/'unused.json'), catalog_repository=repo)
        payload = dict(contractVersion='2.0.0',countryCode='CN',scope=dict(scopeType='GLOBAL',ownerOemId=None),
                       provinceObjectId=uid(2),cityObjectId=uid(30),countyObjectId=None,
                       gridAreaObjectId=None,priceAreaObjectId=None,businessMonths=['2026-07','2026-08'])
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            response=await client.post('/api/v2/catalog/geo-grid/resolve',json=payload)
            assert response.status_code == 200, response.text
            assert [m['priceAreaObjectId'] for m in response.json()['months']] == [uid(11),uid(13)]
            assert reads == 1
            # Next request must see a newly saved name, with no long-lived data cache.
            area=repo._records[uid(113)][1]
            area['data']['displayName']='SYNTHETIC changed after publication'
            before=reads
            again=await client.post('/api/v2/catalog/geo-grid/resolve',json=payload)
            assert again.status_code == 200 and reads == before+1
            for bad in [[],['2026-07']*2,['2026-00'],['0000-01'],['2025-12','2026-01']]:
                assert (await client.post('/api/v2/catalog/geo-grid/resolve',json={**payload,'businessMonths':bad})).status_code == 422
            assert (await client.post('/api/v2/catalog/geo-grid/resolve',json={**payload,'businessMonth':'2026-07'})).status_code == 422
            assert (await client.post('/api/v2/catalog/geo-grid/resolve',json={**payload,'businessMonth':None})).status_code == 422
    asyncio.run(run())
