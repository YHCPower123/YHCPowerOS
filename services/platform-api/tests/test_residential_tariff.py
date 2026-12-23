"""SYNTHETIC contract/lifecycle tests; these values are not official tariffs."""
import asyncio
from copy import deepcopy
import importlib
import pytest
from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest, CatalogRuntimeError
from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService


def consumer(record):
    value=deepcopy(record);value['data'].pop('sourceNotes',None);return value


def uid(n):
    return f'00000000-0000-4000-8000-{n:012d}'


def state(status='UNKNOWN', value=None):
    return {'status': status, 'value': value}


def data(country='CN'):
    return dict(countryCode=country, priceAreaObjectId=uid(120 if country=='CN' else 220),
        priceAreaReleaseId=uid(121 if country=='CN' else 221), usePurpose='RESIDENTIAL',
        voltageBand='LT_1_KV', schemeCode='SYNTHETIC_STANDARD', displayName='SYNTHETIC example',
        effectiveFromMonth='2025-05', effectiveToMonthExclusive=None,
        currency='CNY' if country=='CN' else 'VND', energyUnit=f'{"CNY" if country=="CN" else "VND"}/kWh',
        taxTreatment='UNKNOWN', cycle={'kind':'UNKNOWN'},
        seasons=[dict(seasonId='SYNTHETIC', applicability={'kind':'UNKNOWN'},
            periods={k:dict(status='NOT_APPLICABLE', intervals=[]) for k in ('PEAK','FLAT','VALLEY')},
            tiers=[dict(lowerExclusiveKwh='0',upperInclusiveKwh=None,
                allDayPrice=state('KNOWN','0.0000'), prices={k:state('NOT_APPLICABLE') for k in ('PEAK','FLAT','VALLEY')})])],
        provenance={'kind':'SYNTHETIC','recordId':'synthetic-only','version':'1','fieldPaths':{}},sourceNotes='SYNTHETIC')


def request(d=None):
    d=d or data()
    return CatalogDraftRequest.model_validate(dict(categoryCode='RETAIL_TOU_TARIFF',objectId=None,
        scopeType='GLOBAL',ownerOemId=None,validFrom=d['effectiveFromMonth']+'-01T00:00:00Z',
        validTo=d['effectiveToMonthExclusive']+'-01T00:00:00Z' if d['effectiveToMonthExclusive'] else None,
        sourceRefs=[dict(sourceId=uid(900),sourceTypeCode='SYNTHETIC_SOURCE',locator='synthetic://residential')],data=d))


def model():
    try: m=importlib.import_module('yhcpower_platform.residential_tariff')
    except ModuleNotFoundError: pytest.fail('residential v2 contract is not implemented')
    return m.ResidentialTariffData


def test_lossless_states_zero_unbounded_and_arbitrary_nonmonotonic_tiers():
    d=data(); tiers=d['seasons'][0]['tiers']
    for i in range(6):
        tiers.insert(i,dict(lowerExclusiveKwh=str(i),upperInclusiveKwh=str(i+1),allDayPrice=state('KNOWN',str(6-i)),prices={'PEAK':state(), 'FLAT':state('NOT_APPLICABLE'),'VALLEY':state('KNOWN','0')}))
    tiers[-1]['lowerExclusiveKwh']='6'
    assert model().model_validate(d).model_dump(mode='json',by_alias=True)==d


@pytest.mark.parametrize('mutate',[
    lambda d:d.update(voltageBand='GE_1_KV'),lambda d:d.update(usePurpose='PRODUCTION'),
    lambda d:d.update(effectiveFromMonth='2025-13'),lambda d:d.update(currency='VND'),
    lambda d:d['seasons'][0]['tiers'][0].update(allDayPrice=state('KNOWN',0)),
    lambda d:d['seasons'][0]['tiers'][0].update(allDayPrice=state('UNKNOWN','0')),
    lambda d:d['seasons'][0]['tiers'][0]['prices'].pop('FLAT'),
    lambda d:d.update(projectOverrides={'allDayPrice':'3'}),
])
def test_rejects_ambiguous_or_out_of_product_inputs(mutate):
    d=data(); mutate(d)
    with pytest.raises(ValueError): model().model_validate(d)


@pytest.mark.parametrize('cycle',[
    {'kind':'CALENDAR_YEAR'}, {'kind':'METERING_YEAR','anchorMonthDay':'07-15','boundaryDescription':'SYNTHETIC anniversary'},
    {'kind':'BILLING_MONTH','boundaryDescription':'SYNTHETIC meter read day 16'}, {'kind':'UNKNOWN'}])
@pytest.mark.parametrize('season',[
    {'kind':'ALL_YEAR'}, {'kind':'MONTHS','months':[11,12,1,2]},
    {'kind':'DATE_RANGE','startMonthDay':'11-15','endMonthDayExclusive':'03-16'}, {'kind':'UNKNOWN'}])
def test_explicit_cycle_and_season_roundtrip(cycle,season):
    d=data();d['cycle']=cycle;d['seasons'][0]['applicability']=season
    assert model().model_validate(d).model_dump(mode='json',by_alias=True)==d


def test_save_reload_publish_and_month_selection_never_use_industrial_fallback():
    async def run():
        repo=InMemoryCatalogRepository();repo._price_area_countries.update({uid(120):'CN',uid(220):'VN'})
        service=CatalogService(repo)
        for country in ['CN','VN']:
            d=data(country);draft=await service.create_draft('retail-tou-tariffs',request(d),uid(901),schema_version='2.0.0')
            assert (await repo.get(draft['release']['releaseId']))[1]['data']==d
            published=await service.publish('retail-tou-tariffs',draft['release']['releaseId'],uid(901))
            assert published['data']==d
            selected=await service.select_residential_effective(country_code=country,price_area_object_id=d['priceAreaObjectId'],business_month='2025-05',scheme_code=d['schemeCode'],voltage_kv='0.22')
            assert selected['record']==consumer(published)
            missing=await service.select_residential_effective(country_code=country,price_area_object_id=d['priceAreaObjectId'],business_month='2025-04',scheme_code=d['schemeCode'],voltage_kv='0.22')
            assert missing['status']=='MISSING' and missing['record'] is None
    asyncio.run(run())


def test_review_source_samples_preserve_digits_states_and_five_vn_months():
    import json
    from pathlib import Path
    root=Path(__file__).resolve().parents[3]/'tests/fixtures/residential'
    samples=json.loads((root/'review-samples.json').read_text())
    originals=json.loads((root/'source-record-excerpts.json').read_text())['records']
    assert samples['readyForProductionImport'] is False
    assert len(samples['records'])==6
    assert sum(len(d['seasons'][0]['tiers']) for d in samples['records'])==33
    for d,src in zip(samples['records'],originals):
        assert model().model_validate(d).model_dump(mode='json',by_alias=True)==d
        assert (d['effectiveFromMonth'],d['effectiveToMonthExclusive'])==(max('2023-01',src['billing_effective_from'][:7]),src['billing_effective_to_exclusive'][:7] if src['billing_effective_to_exclusive'] else None)
        assert d['provenance']['recordId']==src['record_id']
        for actual,source in zip(d['seasons'][0]['tiers'],src['tiers']):
            assert actual['allDayPrice']==state(source['rate_state']['whole_day']['status'].upper(),source['rates']['whole_day'])
            for key,raw in [('PEAK','peak'),('FLAT','flat'),('VALLEY','off_peak')]:
                assert actual['prices'][key]==state(source['rate_state'][raw]['status'].upper(),source['rates'][raw])
    assert samples['records'][0]['seasons'][0]['tiers'][0]['allDayPrice']['value']=='0.5380'
    assert [d['effectiveFromMonth'] for d in samples['records'][1:]]==['2023-01','2023-05','2023-11','2024-10','2025-05']


def test_publish_rejects_country_area_mismatch_without_revision_change():
    async def run():
        repo=InMemoryCatalogRepository();repo._price_area_countries[uid(120)]='VN'
        service=CatalogService(repo)
        draft=await service.create_draft('retail-tou-tariffs',request(),uid(901),schema_version='2.0.0')
        before=repo._formal_revision
        with pytest.raises(CatalogRuntimeError): await service.publish('retail-tou-tariffs',draft['release']['releaseId'],uid(901))
        assert repo._formal_revision==before
    asyncio.run(run())


def test_month_history_scheme_gaps_voltage_and_no_industrial_fallback():
    async def run():
        repo=InMemoryCatalogRepository();repo._price_area_countries[uid(120)]='CN'
        service=CatalogService(repo)
        for start,end,scheme,value in [('2025-05','2025-06','SYNTHETIC_STANDARD','1'),('2025-07',None,'SYNTHETIC_STANDARD','2'),('2025-05',None,'SYNTHETIC_OTHER','3')]:
            d=data();d.update(effectiveFromMonth=start,effectiveToMonthExclusive=end,schemeCode=scheme)
            d['seasons'][0]['tiers'][0]['allDayPrice']['value']=value
            draft=await service.create_draft('retail-tou-tariffs',request(d),uid(901),schema_version='2.0.0')
            await service.publish('retail-tou-tariffs',draft['release']['releaseId'],uid(901))
        async def select(day,scheme='SYNTHETIC_STANDARD',voltage='0.22'):
            return await service.select_residential_effective(country_code='CN',price_area_object_id=uid(120),business_month=day,scheme_code=scheme,voltage_kv=voltage)
        assert (await select('2025-05'))['record']['data']['seasons'][0]['tiers'][0]['allDayPrice']['value']=='1'
        assert (await select('2025-06'))=={'status':'MISSING','record':None}
        assert (await select('2025-07'))['record']['data']['seasons'][0]['tiers'][0]['allDayPrice']['value']=='2'
        assert (await select('2025-06','SYNTHETIC_OTHER'))['status']=='RESOLVED'
        assert (await select('2025-06','ABSENT_SCHEME'))['status']=='MISSING'
        for voltage in ['1','1.0','10','-0.1','NaN']:
            with pytest.raises(CatalogRuntimeError): await select('2025-05',voltage=voltage)
        d=data();draft=await service.create_draft('retail-tou-tariffs',request(d),uid(901),schema_version='2.0.0')
        with pytest.raises(CatalogRuntimeError,match='overlap'):await service.publish('retail-tou-tariffs',draft['release']['releaseId'],uid(901))
    asyncio.run(run())


def test_actual_api_uses_existing_country_feature_operation_gate_and_exact_values(tmp_path):
    import json
    from pathlib import Path
    import httpx
    from yhcpower_platform.main import create_app
    from yhcpower_platform.settings import Settings
    context=deepcopy(json.loads((Path(__file__).resolve().parents[3]/'tests/fixtures/catalog-access-behavior.json').read_text())['cases'][0]['input']['context'])
    context['grants']=[{'grantRef':'TEST:residential','countryCodes':['CN','VN'],'featureCodes':['RETAIL_TOU_TARIFF'],'operations':['READ','MAINTAIN','MANIFEST','CHUNK'],'scope':{'scopeType':'GLOBAL','ownerOemId':None}}]
    async def run():
        repo=InMemoryCatalogRepository();repo._price_area_countries.update({uid(120):'CN',uid(220):'VN'})
        app=create_app(settings=Settings(environment='dev',version_manifest_path=tmp_path/'unused.json'),catalog_repository=repo,catalog_access_provider=lambda _:context,catalog_access_test_mode=True)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            headers={'X-YHCPower-Actor-Id':uid(901)}
            for country in ['CN','VN']:
                payload=request(data(country)).model_dump(mode='json',by_alias=True)
                response=await client.post('/api/v2/admin/catalog/retail-tou-tariffs?schemaVersion=2.0.0',json=payload,headers=headers)
                assert response.status_code==201,response.text
                rid=response.json()['release']['releaseId']
                published=await client.post(f'/api/v1/admin/catalog/retail-tou-tariffs/{rid}/publish',headers=headers)
                assert published.status_code==200,published.text
                params=dict(countryCode=country,priceAreaObjectId=payload['data']['priceAreaObjectId'],businessMonth='2025-05',schemeCode='SYNTHETIC_STANDARD',voltageKv='0.22')
                result=await client.get('/api/v2/catalog/retail-tou-tariffs/residential/effective',params=params)
                assert result.status_code==200,result.text
                assert result.json()['record']==consumer(published.json())
                params['countryCode']='VN' if country=='CN' else 'CN'
                assert (await client.get('/api/v2/catalog/retail-tou-tariffs/residential/effective',params=params)).status_code==403
            context['grants']=[]
            denied=await client.post('/api/v2/admin/catalog/retail-tou-tariffs?schemaVersion=2.0.0',json=payload,headers=headers)
            assert denied.status_code==403
            context['grants']=[{'grantRef':'TEST:wrong-feature','countryCodes':['VN'],'featureCodes':['GEO_GRID'],'operations':['READ'],'scope':{'scopeType':'GLOBAL','ownerOemId':None}}]
            params.update(countryCode='VN',priceAreaObjectId=uid(220))
            assert (await client.get('/api/v2/catalog/retail-tou-tariffs/residential/effective',params=params)).status_code==403
    asyncio.run(run())


def test_correction_and_new_effective_month_keep_real_history_without_shadow_values():
    async def run():
        repo=InMemoryCatalogRepository();repo._price_area_countries[uid(120)]='CN';service=CatalogService(repo)
        first=await service.create_draft('retail-tou-tariffs',request(),uid(901),schema_version='2.0.0')
        published=await service.publish('retail-tou-tariffs',first['release']['releaseId'],uid(901))
        correction=await service.copy_to_draft('retail-tou-tariffs',published['release']['releaseId'],uid(901))
        d=deepcopy(correction['data']);d['seasons'][0]['tiers'][0]['allDayPrice']['value']='2.00'
        await service.update_draft('retail-tou-tariffs',correction['release']['releaseId'],request(d),uid(901))
        corrected=await service.publish('retail-tou-tariffs',correction['release']['releaseId'],uid(901))
        assert await repo.get(published['release']['releaseId']) is None
        successor=await service.copy_to_draft('retail-tou-tariffs',corrected['release']['releaseId'],uid(901))
        d=deepcopy(successor['data']);d.update(effectiveFromMonth='2026-10');d['seasons'][0]['tiers'][0]['allDayPrice']['value']='3.00'
        await service.update_draft('retail-tou-tariffs',successor['release']['releaseId'],request(d),uid(901))
        await service.publish('retail-tou-tariffs',successor['release']['releaseId'],uid(901))
        results=[]
        for day in ['2026-09','2026-10']:
            results.append((await service.select_residential_effective(country_code='CN',price_area_object_id=uid(120),scheme_code='SYNTHETIC_STANDARD',business_month=day,voltage_kv='0.22'))['record'])
        assert results[0]['data']['effectiveToMonthExclusive']=='2026-10'
        assert [r['data']['seasons'][0]['tiers'][0]['allDayPrice']['value'] for r in results]==['2.00','3.00']
        assert all(r['release']['status']!='INACTIVE' for r in await repo.list('retail-tou-tariffs'))
    asyncio.run(run())


def test_residential_rejects_legacy_inactivation_without_mutating_formal_values():
    async def run():
        repo=InMemoryCatalogRepository();repo._price_area_countries[uid(120)]='CN';service=CatalogService(repo)
        draft=await service.create_draft('retail-tou-tariffs',request(),uid(901),schema_version='2.0.0')
        formal=await service.publish('retail-tou-tariffs',draft['release']['releaseId'],uid(901))
        with pytest.raises(CatalogRuntimeError,match='explicit month'):
            await service.inactivate('retail-tou-tariffs',formal['release']['releaseId'],uid(901))
        assert (await repo.get(formal['release']['releaseId']))[1]==formal
    asyncio.run(run())
