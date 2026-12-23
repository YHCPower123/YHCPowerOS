"""Opt-in projection: immutable legacy bytes and exact business facts."""
import asyncio
from copy import deepcopy
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, FormatChecker

from yhcpower_platform.catalog_distribution import artifacts
from yhcpower_platform.catalog_distribution.artifacts import ArtifactStore, ArtifactError

ROOT = Path(__file__).resolve().parents[3]
SCHEMA = ROOT / 'contracts/catalog/data-distribution/business-1/schema.json'
SCOPE = dict(countryCode='CN',scopeType='GLOBAL',ownerOemId=None,
             featureCodes=['GEO_GRID','PROXY_TARIFF','RETAIL_TOU_TARIFF','TOU_PERIOD'])

def source():
    s=json.loads(Path(__file__).with_name('catalog_distribution_v1_formal.fixture.json').read_text())
    s['catalogs']['retail-tou-tariffs']={'records':[]}
    s['catalogs']['tou-plans']['v4Boundaries']=[]
    s['contentScope']=deepcopy(SCOPE)
    return s

def projector():
    from yhcpower_platform.catalog_distribution.projection import project_record,project_snapshot
    return project_record,project_snapshot

def validator():
    assert SCHEMA.exists(), 'business-1 strict shared contract missing'
    schema=json.loads(SCHEMA.read_text());Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema,format_checker=FormatChecker())

def test_new_contract_exists_without_relaxing_legacy():
    v=validator()
    assert v.is_valid({'projection':'business-unknown'}) is False

def test_white_list_preserves_business_values_and_never_mutates_source():
    project_record,project_snapshot=projector()
    s=source();before=deepcopy(s)
    projected=project_snapshot(s)
    assert s==before
    assert projected['projection']=='business-1'
    for kind,part in s['catalogs'].items():
        for old,new in zip(part['records'],projected['catalogs'][kind]['records'],strict=True):
            for key,value in new['data'].items(): assert value==old['data'][key]
            assert new==project_record(old)
            assert set(new['release']['sourceRefs'][0])=={'sourceId','sourceTypeCode'}
            assert not set(new['release']) & {'createdAt','createdBy','publishedAt','publishedBy'}
    proxy=projected['catalogs']['proxy-tariffs']['records'][0]['data']
    assert proxy['rates']==s['catalogs']['proxy-tariffs']['records'][0]['data']['rates']
    assert not set(proxy)&{'sourceName','sourceUrl','collectDate','sourceLocator','draftRevision'}
    assert projected['catalogs']['geo-grid']['selectionExclusions']==[]

def test_residential_facts_zero_unknown_na_unbounded_cycle_and_origin_survive():
    project_record,_=projector()
    from test_catalog_scoped_read import seeded
    async def run():
        repo,_=await seeded()
        rows=await repo.list('retail-tou-tariffs')
        for row in rows:
            old=deepcopy(row);projected=project_record(row)
            assert row==old
            assert projected['data']=={k:v for k,v in row['data'].items() if k not in ('provenance','sourceNotes')}
            assert projected['dataOrigin']['kind']==row['data']['provenance']['kind']
            validator().evolve(schema={'$ref':'#/$defs/record', '$defs':validator().schema['$defs']}).validate(projected)
        row=deepcopy(rows[0]);tier=row['data']['seasons'][0]['tiers'][0]
        tier.update(lowerExclusiveKwh='0',upperInclusiveKwh=None,allDayPrice={'status':'UNKNOWN','value':None},
                    prices={'PEAK':{'status':'KNOWN','value':'0'},'FLAT':{'status':'NOT_APPLICABLE','value':None},'VALLEY':{'status':'UNKNOWN','value':None}})
        row['data']['cycle']={'kind':'METERING_YEAR','anchorMonthDay':None,'boundaryDescription':'SYNTHETIC unknown anchor'}
        row['data']['seasons'][0]['applicability']={'kind':'DATE_RANGE','startMonthDay':'11-01','endMonthDayExclusive':'03-01'}
        assert project_record(row)['data']['seasons']==row['data']['seasons']
        assert project_record(row)['data']['cycle']==row['data']['cycle']
    asyncio.run(run())

def test_same_revision_projection_isolation_and_schema_engineering_rejection(tmp_path):
    _,project_snapshot=projector();v=validator();s=source()
    root=ArtifactStore(tmp_path);legacy=root.scoped(SCOPE)
    first=legacy.publish(s,current_revision=lambda:42)
    old_bytes={c['chunkId']:legacy.chunk(first['packageId'],c['chunkId']) for c in first['chunks']}
    business=root.for_projection('business-1').scoped(SCOPE)
    new=business.publish(s,current_revision=lambda:42)
    assert first['packageId']!=new['packageId'];assert new['projection']=='business-1'
    assert business.status(42)['projection']=='business-1'
    assert legacy.current_manifest()==first
    assert business.current_manifest()==new
    v.validate(new);v.validate(business.status(42))
    for c in new['chunks']:
        chunk=json.loads(business.chunk(new['packageId'],c['chunkId']));v.validate(chunk)
        assert chunk['records']==project_snapshot(s)['catalogs'][c['catalogType']]['records']
        assert legacy.chunk(first['packageId'],c['chunkId'])==old_bytes[c['chunkId']]
        if chunk['records']:
            for container,key,val in [(chunk['records'][0]['release'],'createdAt','2026-01-01T00:00:00Z'),
                                      (chunk['records'][0]['release']['sourceRefs'][0],'locator','private://trace'),
                                      (chunk['records'][0]['data'],'provenance',{})]:
                container[key]=val;assert not v.is_valid(chunk),key;del container[key]
    changed=deepcopy(s);changed['catalogs']['proxy-tariffs']['records'][0]['data']['rates'][0]['energyPrice']='0.999'
    with pytest.raises(ArtifactError,match='SAME_REVISION_CONTENT_CONFLICT'):
        business.publish(changed,current_revision=lambda:42)
    assert business.current_manifest()==new
    with pytest.raises(ArtifactError,match='FORMAL_REVISION_CHANGED'):
        business.publish({**s,'revision':43},current_revision=lambda:44)
    assert business.current_manifest()==new and legacy.current_manifest()==first
    with pytest.raises(ArtifactError,match='UNKNOWN_PROJECTION'):root.for_projection('../legacy')
    with pytest.raises(ArtifactError,match='CONTENT_SCOPE_REQUIRED'):
        root.for_projection('business-1').publish({k:v for k,v in s.items() if k!='contentScope'},current_revision=lambda:42)

def test_full_geo_proof_is_derived_before_trace_removal():
    _,project_snapshot=projector()
    from test_geo_review_repair import legacy_service
    from yhcpower_platform.catalog_runtime.monthly_catalog import _legacy_binding_shadows,geo_month_selection_records
    async def run():
        records=await (await legacy_service()).repository.list('geo-grid')
        s=source();s['catalogs']['geo-grid']['records']=records
        selected=project_snapshot(s)['catalogs']['geo-grid']
        ids={x['releaseId'] for x in selected['selectionExclusions']}
        assert ids==_legacy_binding_shadows(records) and len(ids)==6
        assert {x['reason'] for x in selected['selectionExclusions']}=={'REPLACED_GEO_BINDING'}
        actual=[r for r in selected['records'] if r['release']['releaseId'] not in ids]
        for m in range(1,13):
            old=geo_month_selection_records(records,f'2026-{m:02}')
            new=geo_month_selection_records(actual,f'2026-{m:02}')
            assert [(r['release']['releaseId'],r['release']['validFrom'],r['release']['validTo'],r['data']) for r in old]==[(r['release']['releaseId'],r['release']['validFrom'],r['release']['validTo'],r['data']) for r in new]
        bad=deepcopy(records)
        for r in bad:
            for ref in r['release']['sourceRefs']:ref['sha256']='0'*64
        s['catalogs']['geo-grid']['records']=bad
        assert project_snapshot(s)['catalogs']['geo-grid']['selectionExclusions']==[]
    asyncio.run(run())

def test_http_explicit_projection_separates_country_feature_and_chunk_access(tmp_path):
    import httpx
    from fastapi import FastAPI
    from test_country_catalog import test_access_context
    from yhcpower_platform.catalog_access import CatalogAccessGate
    from yhcpower_platform.catalog_distribution.routes import create_distribution_router
    root=ArtifactStore(tmp_path);s=source()
    old=root.scoped(SCOPE).publish(s,current_revision=lambda:42)
    new=root.for_projection('business-1').scoped(SCOPE).publish(s,current_revision=lambda:42)
    context=test_access_context();context['grants'][0]['countryCodes']=['CN']
    app=FastAPI();app.include_router(create_distribution_router(root,lambda:42,production=False,
        access_gate=CatalogAccessGate(lambda _:context,allow_test=True)))
    async def run():
        params={'countryCode':'CN','featureCodes':','.join(SCOPE['featureCodes'])}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as c:
            assert (await c.get('/api/v1/catalog-data/manifest',params=params)).json()==old
            q={**params,'projection':'business-1'}
            response=await c.get('/api/v1/catalog-data/manifest',params=q)
            assert response.json()==new
            assert (await c.get('/api/v1/catalog-data/status',params=q)).json()['projection']=='business-1'
            for desc in new['chunks']:
                r=await c.get(f"/api/v1/catalog-data/packages/{new['packageId']}/chunks/{desc['chunkId']}",params=q)
                assert r.status_code==200 and artifacts._sha(r.content)==desc['sha256']
                assert (await c.get(f"/api/v1/catalog-data/packages/{old['packageId']}/chunks/{desc['chunkId']}",params=q)).status_code==404
            assert (await c.get('/api/v1/catalog-data/manifest',params={**q,'projection':'nope'})).status_code==422
            assert (await c.get('/api/v1/catalog-data/manifest',params={**q,'countryCode':'VN'})).status_code==403
            assert (await c.get('/api/v1/catalog-data/manifest',params={**q,'scopeType':'OEM','ownerOemId':'00000000-0000-4000-8000-000000000002'})).status_code==403
            assert (await c.get('/api/v1/catalog-data/manifest',params={**q,'featureCodes':'NOT_GRANTED'})).status_code==403
    asyncio.run(run())

def test_consumer_api_uses_same_projector_after_scoped_selection_and_retains_absence():
    import httpx
    from test_catalog_scoped_read import seeded,app_for
    project_record,_=projector()
    async def run():
        repo,_=await seeded();row=next(r for r in await repo.list('retail-tou-tariffs') if r['data']['countryCode']=='VN')
        d=row['data'];path='/api/v2/catalog/retail-tou-tariffs/residential/effective'
        q=dict(countryCode='VN',priceAreaObjectId=d['priceAreaObjectId'],schemeCode=d['schemeCode'],voltageKv='0.22',businessMonth=d['effectiveFromMonth'])
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app_for(repo)),base_url='http://test') as c:
            old=(await c.get(path,params=q)).json()
            new=(await c.get(path,params={**q,'projection':'business-1'})).json()
            assert new['projection']=='business-1' and new['status']==old['status']
            assert new['record']==project_record(old['record'])
            exact=(await c.get('/api/v1/catalog/retail-tou-tariffs/'+row['release']['releaseId'],params={'projection':'business-1'})).json()
            assert exact['record']==new['record']
            assert (await c.get(path,params={**q,'projection':'wrong'})).status_code==422
            assert (await c.get(path,params={**q,'projection':'business-1','countryCode':'CN'})).status_code==403
            missing=(await c.get(path,params={**q,'projection':'business-1','schemeCode':'SYNTHETIC_MISSING'})).json()
            assert missing=={'projection':'business-1','status':'MISSING','record':None}
    asyncio.run(run())

def test_production_update_check_requires_product_session_and_explicit_activation(tmp_path):
    import httpx
    import os
    from fastapi import FastAPI
    from yhcpower_platform.catalog_access import CatalogAccessGate
    from yhcpower_platform.catalog_distribution.routes import create_distribution_router
    from yhcpower_platform.identity_oem.product_wechat_access import ProductWechatAccess

    class Official:
        async def desktop_session(self, token, replacement):
            return {"userId": "00000000-0000-4000-8000-000000000001"} if token == "a" * 43 else None

    class SettingsService:
        async def get(self):
            return {}

    if os.name == "nt":
        tmp_path = tmp_path.with_segments("\\\\?\\" + str(tmp_path))
    root = ArtifactStore(tmp_path)
    manifest = root.for_projection("business-1").scoped(SCOPE).publish(source(), current_revision=lambda: 42)
    gate = CatalogAccessGate(ProductWechatAccess(Official(), "production", "https://product.example.test"))
    params = {"countryCode": "CN", "projection": "business-1", "featureCodes": ",".join(SCOPE["featureCodes"])}
    headers = {"Authorization": "Bearer " + "a" * 43, "X-YHCPower-Client-Id": "desktop-product"}
    path = "/api/v1/catalog-data/updates/check"
    body = {"installedHeads": {}}

    async def run():
        for enabled in (False, True):
            app = FastAPI()
            app.include_router(create_distribution_router(
                root, lambda: 42, production=True, production_enabled=enabled,
                access_gate=gate, settings_service=SettingsService(),
            ))
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                assert (await client.post(path, params=params, json=body)).status_code == 401
                response = await client.post(path, params=params, headers=headers, json=body)
                assert response.status_code == (200 if enabled else 503)
                if enabled:
                    assert response.json()["packageId"] == manifest["packageId"]
                    denied = await client.post(path, params={**params, "scopeType": "OEM",
                                               "ownerOemId": "00000000-0000-4000-8000-000000000002"},
                                               headers=headers, json=body)
                    assert denied.status_code == 403
    asyncio.run(run())

def test_builder_opt_in_and_reconciler_register_only_explicit_business_scopes(tmp_path,monkeypatch):
    from yhcpower_platform.catalog_distribution import cli
    calls=[]
    class Connection:
        async def close(self):pass
    async def connect(url):return Connection()
    async def revision(url):return 42
    async def read(connection,**kwargs):calls.append(kwargs);return source()
    monkeypatch.setattr(cli.asyncpg,'connect',connect);monkeypatch.setattr(cli,'_revision',revision)
    monkeypatch.setattr(cli,'read_formal_snapshot',read)
    monkeypatch.setattr(cli,'restrict_snapshot',lambda s,**kw:s)
    async def run():
        result=await cli.build('synthetic://owned',tmp_path,country_code='CN',feature_codes=SCOPE['featureCodes'],projection='business-1')
        assert result['projection']=='business-1'
        assert calls==[dict(scope_type='GLOBAL',owner_oem_id=None,include_country_index=True,country_code='CN',feature_codes=SCOPE['featureCodes'])]
        builds=[]
        async def builder(url,path,**kw):builds.append(kw)
        async def next_revision(url):return 43
        monkeypatch.setattr(cli,'build',builder);monkeypatch.setattr(cli,'_revision',next_revision)
        await cli.reconcile_once('synthetic://owned',tmp_path)
        assert builds==[{},dict(country_code='CN',feature_codes=SCOPE['featureCodes'],scope_type='GLOBAL',owner_oem_id=None,projection='business-1')]
        assert not (tmp_path/'scopes').exists()
    asyncio.run(run())

def test_response_outer_envelope_is_also_a_whitelist():
    from yhcpower_platform.catalog_distribution.projection import project_response
    annual={'priceAreaObjectId':'area','sourcePriceAreaObjectId':'base','countryCode':'CN','year':2026,'trace':'private',
        'months':[dict(simulationMonth='2026-01',status='MISSING',matchType=None,releaseId=None,
            sourceVersion='audit',publishedAt='2026-01-01T00:00:00Z',periods=[],effectiveMonth=None,validFrom=None,
            sourceIssues=[dict(severity='WARNING',code='SOURCE_WARNING',sourceId='source',locator='private')])]}
    out=project_response(annual,'business-1')
    assert 'trace' not in out
    assert not set(out['months'][0])&{'publishedAt','sourceVersion'}
    assert out['months'][0]['sourceIssues']==[dict(severity='WARNING',code='SOURCE_WARNING',sourceId='source')]
    assert out['months'][0]['periods']==[] and out['months'][0]['status']=='MISSING'

def test_legacy_package_digest_is_frozen_at_67a8(tmp_path):
    # Computed with git show 67a8e1...:artifacts.py, not with this implementation.
    m=ArtifactStore(tmp_path).scoped(SCOPE).publish(source(),current_revision=lambda:42)
    assert m['packageId']=='235e8beee8d4f52c542850b649ce66b3b9e532f6cd13c5e24ae4e742dc9ac238'
    assert [c['sha256'] for c in m['chunks']]==[
        '1eb5a3059879c6f8a84abb7e0620bd6f504fb801ae15509bc6a6cceeeb40f939',
        '5e5095ca0238526b929aac3053c3639d675f304b2108377bef71446506b4b9e0',
        '45e9d35c1a69f047631bdc05f13a7e44cba0d4ecbd439ab29481873044fbdd07',
        '8f11781b9b913960922a91ab4e42465a6df4caae9a496d31ce16a2ee0f7df792']

def test_consumer_response_contract_has_strict_engineering_free_shape():
    v=validator();defs=v.schema['$defs']
    assert 'consumerResponse' in defs
    validate=v.evolve(schema={'$ref':'#/$defs/consumerResponse','$defs':defs})
    body={'projection':'business-1','status':'MISSING','record':None}
    validate.validate(body)
    assert not validate.is_valid({**body,'publishedAt':'2026-10-05T00:00:00Z'})
    assert not validate.is_valid({**body,'projection':'legacy'})

def test_projection_failure_is_failed_without_advancing_current(tmp_path):
    s=source();store=ArtifactStore(tmp_path).for_projection('business-1').scoped(SCOPE)
    current=store.publish(s,current_revision=lambda:42)
    s['revision']=43;s['catalogs']['proxy-tariffs']['records'][0]['release']['schemaVersion']='99.0.0'
    with pytest.raises(ValueError,match='UNSUPPORTED_BUSINESS_RECORD'):store.publish(s,current_revision=lambda:43)
    assert store.current_manifest()==current
    assert store.status(43)['status']=='FAILED'
    assert store.status(43)['error']=='ValueError'

@pytest.mark.parametrize('body',[
    {'projection':'business-1'},
    {'projection':'business-1','status':'NOT_A_STATUS','record':None},
    {'projection':'business-1','status':'RESOLVED','record':None},
    {'projection':'business-1','months':[]},
    {'projection':'business-1','months':[{'projection':'business-1','businessMonth':'2026-01','status':'MISSING','record':None}]*13},
])
def test_consumer_schema_rejects_incomplete_or_impossible_results(body):
    v=validator();assert not v.evolve(schema={'$ref':'#/$defs/consumerResponse','$defs':v.schema['$defs']}).is_valid(body)

def test_real_tou_annual_response_preserves_resolved_stopped_and_missing():
    import httpx
    from test_country_catalog import seeded_service,record,uid
    from test_catalog_scoped_read import app_for
    async def run():
        service=await seeded_service();repo=service.repository
        row=record('TOU_PLAN',80,180,dict(priceAreaObjectId=uid(11),priceAreaReleaseId=uid(111),displayName='SYNTHETIC year',
            applicableCities=[],applicableUserCategories=[],applicableUserTypes=[],periods=[dict(month=m,dayTypeCode='ORDINARY',startMinute=0,endMinute=1440,tierCode='FLAT',order=m) for m in range(1,13)]),schema_version='3.0.0',business_month='2026-01')
        row['release'].update(status='INACTIVE',businessEndMonth='2026-06',stoppedFromMonth='2026-04')
        await repo.save('tou-plans',row)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app_for(repo)),base_url='http://test') as c:
            path='/api/v2/catalog/tou-plans/effective-year';q=dict(countryCode='CN',priceAreaObjectId=uid(11),year=2026)
            old=(await c.get(path,params=q)).json();new=(await c.get(path,params={**q,'projection':'business-1'})).json()
            assert [m['status'] for m in new['months']]==['RESOLVED']*3+['STOPPED']*2+['MISSING']*7
            assert [m['periods'] for m in old['months']]==[m['periods'] for m in new['months']]
            v=validator();v.evolve(schema={'$ref':'#/$defs/consumerResponse','$defs':v.schema['$defs']}).validate(new)
            bad=deepcopy(new);bad['months']=bad['months'][:11]
            assert not v.evolve(schema={'$ref':'#/$defs/consumerResponse','$defs':v.schema['$defs']}).is_valid(bad)
    asyncio.run(run())
