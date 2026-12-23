"""User-authoritative policy-month rules, distinct from seasonal/billing facts."""
import asyncio
from copy import deepcopy
import pytest
from test_residential_tariff import data, uid
from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest,CatalogRuntimeError
from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService


def month_request(start=None,end=None,record_id='SYNTHETIC_A'):
    d=data();d.pop('effectiveFrom',None);d.pop('effectiveToExclusive',None)
    d.update(effectiveFromMonth=start,effectiveToMonthExclusive=end)
    d['provenance']['recordId']=record_id
    return CatalogDraftRequest.model_validate(dict(categoryCode='RETAIL_TOU_TARIFF',objectId=None,scopeType='GLOBAL',ownerOemId=None,
        validFrom='2023-01-01T00:00:00Z',validTo=None,sourceRefs=[dict(sourceId=uid(900),sourceTypeCode='SYNTHETIC_SOURCE',locator='synthetic://month')],data=d))


@pytest.mark.parametrize('start,expected',[(None,'2023-01'),('','2023-01'),('2012-07-01','2023-01'),('2023-05-04','2023-05'),('2025-05-10','2025-05'),('2026-10','2026-10')])
def test_saved_policy_month_defaults_and_normalization_preserve_admin_original(start,expected):
    async def run():
        repo=InMemoryCatalogRepository();repo._price_area_countries[uid(120)]='CN';service=CatalogService(repo)
        draft=await service.create_draft('retail-tou-tariffs',month_request(start),uid(901),schema_version='2.0.0')
        assert draft['data']['effectiveFromMonth']==expected
        assert draft['release']['businessMonth']==expected
        assert draft['release']['validFrom']==expected+'-01T00:00:00Z'
        assert draft['data']['cycle']=={'kind':'UNKNOWN'}
        if start!=expected:assert '政策月份归一化' in draft['data']['sourceNotes']
        published=await service.publish('retail-tou-tariffs',draft['release']['releaseId'],uid(901))
        selected=await service.select_residential_effective(country_code='CN',price_area_object_id=uid(120),scheme_code='SYNTHETIC_STANDARD',business_month=expected,voltage_kv='0.22')
        assert selected['record']['data']['effectiveFromMonth']==expected
        assert 'sourceNotes' not in selected['record']['data']
        assert 'sourceNotes' not in (await service.get_consumer('retail-tou-tariffs',published['release']['releaseId']))['record']['data']
        assert (await service.get_admin('retail-tou-tariffs',published['release']['releaseId']))['data']['sourceNotes']==draft['data']['sourceNotes']
    asyncio.run(run())


def test_missing_end_stops_at_existing_next_month_without_overwriting_next_policy():
    async def run():
        repo=InMemoryCatalogRepository();repo._price_area_countries[uid(120)]='CN';service=CatalogService(repo)
        next_draft=await service.create_draft('retail-tou-tariffs',month_request('2025-05'),uid(901),schema_version='2.0.0')
        next_record=await service.publish('retail-tou-tariffs',next_draft['release']['releaseId'],uid(901))
        older=await service.copy_to_draft('retail-tou-tariffs',next_record['release']['releaseId'],uid(901))
        await service.update_draft('retail-tou-tariffs',older['release']['releaseId'],month_request('2023-01'),uid(901))
        result=await service.publish('retail-tou-tariffs',older['release']['releaseId'],uid(901))
        assert result['data']['effectiveToMonthExclusive']=='2025-05'
        assert (await repo.get(next_record['release']['releaseId']))[1]==next_record
    asyncio.run(run())


def test_same_month_distinct_policies_and_empty_month_windows_stay_pending():
    async def run():
        repo=InMemoryCatalogRepository();repo._price_area_countries[uid(120)]='CN';service=CatalogService(repo)
        first=await service.create_draft('retail-tou-tariffs',month_request('2025-05-04'),uid(901),schema_version='2.0.0')
        await service.publish('retail-tou-tariffs',first['release']['releaseId'],uid(901))
        conflict=await service.copy_to_draft('retail-tou-tariffs',first['release']['releaseId'],uid(901))
        await service.update_draft('retail-tou-tariffs',conflict['release']['releaseId'],month_request('2025-05-10',record_id='SYNTHETIC_B'),uid(901))
        with pytest.raises(CatalogRuntimeError,match='same month'):
            await service.publish('retail-tou-tariffs',conflict['release']['releaseId'],uid(901))
        assert (await repo.get(conflict['release']['releaseId']))[1]['release']['status']=='DRAFT'
        empty=await service.create_draft('retail-tou-tariffs',month_request('2025-05-04','2025-05-10',record_id='SYNTHETIC_EMPTY'),uid(901),schema_version='2.0.0')
        with pytest.raises(CatalogRuntimeError):await service.publish('retail-tou-tariffs',empty['release']['releaseId'],uid(901))
        assert (await repo.get(empty['release']['releaseId']))[1]['release']['status']=='DRAFT'
    asyncio.run(run())


def test_legacy_industrial_month_actions_never_select_residential_policies():
    async def run():
        from yhcpower_platform.catalog_runtime.models import CatalogMonthRangeRequest
        repo=InMemoryCatalogRepository();repo._price_area_countries[uid(120)]='CN';service=CatalogService(repo)
        draft=await service.create_draft('retail-tou-tariffs',month_request('2025-05'),uid(901),schema_version='2.0.0')
        await service.publish('retail-tou-tariffs',draft['release']['releaseId'],uid(901))
        selection=CatalogMonthRangeRequest.model_validate(dict(countryCode='CN',month='2025-05',scopeType='GLOBAL',ownerOemId=None,priceAreaObjectIds=[uid(120)],dimensions={}))
        for action in ['UPDATE','DELETE','STOP']:
            preview=await service.preview_month_range('retail-tou-tariffs',selection,action,{})
            assert preview['targetCount']==preview['changeCount']==0
    asyncio.run(run())
