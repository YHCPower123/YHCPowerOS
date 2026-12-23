"""Opt-in isolated PostgreSQL tests. Never accepts a production DSN."""
import asyncio
import json
import os
from pathlib import Path
import subprocess
from uuid import UUID
import pytest
from test_residential_tariff import data, request, uid, consumer
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService

ROOT=Path(__file__).resolve().parents[3]
CONTAINER='yhc-residential-20261003'
pytestmark=pytest.mark.skipif(os.environ.get('YHC_RESIDENTIAL_PG')!='1',reason='requires task-owned isolated container')


def sql(database, text):
    p=subprocess.run(['docker','exec','-i',CONTAINER,'psql','-U','postgres','-d',database,'-v','ON_ERROR_STOP=1','-qAt'],input=text,text=True,capture_output=True)
    assert p.returncode==0,p.stderr
    return p.stdout.strip()


@pytest.fixture(scope='module',params=[False,True],ids=['1-40-42','1-42-with-temporary-auth41'])
def database(request):
    migration=ROOT/'database/postgres/migrations/000042_residential_tariff.up.sql'
    assert migration.exists(),'forward migration 42 missing'
    auth=Path('/tmp/residential-auth41-validation.sql')
    assert auth.exists(),'temporary auth41 validation input missing'
    db='residential_with41' if request.param else 'residential_without41'
    sql('postgres',f'DROP DATABASE IF EXISTS {db};')
    sql('postgres',f'CREATE DATABASE {db};')
    sql(db,"DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='yhcpower_app') THEN CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; END IF; END $$;")
    for f in sorted((ROOT/'database/postgres/migrations').glob('*.up.sql')):
        n=int(f.name[:6])
        if n>40:continue
        sql(db,f.read_text())
        if n==10:sql(db,'ALTER TABLE catalog_ui_generation OWNER TO yhcpower_app;')
        if n==16:sql(db,"DO $$ DECLARE t record; BEGIN FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',t.tablename); END LOOP; END $$;")
    if request.param:sql(db,auth.read_text())
    sql(db,migration.read_text())
    assert sql(db,"SELECT count(*) FROM schema_migration WHERE version LIKE '000042%'")=='1'
    assert sql(db,"SELECT count(*) FROM schema_migration WHERE version LIKE '000041%'")==str(int(request.param))
    sql(db,'GRANT SELECT,INSERT,UPDATE ON catalog_object,catalog_release TO yhcpower_runtime; GRANT SELECT,INSERT,DELETE ON catalog_release_source TO yhcpower_runtime; GRANT SELECT ON price_area,catalog_price_area_country,catalog_formal_data_revision,catalog_maintenance_draft_member TO yhcpower_runtime;')
    sql(db,'GRANT SELECT,INSERT,UPDATE,DELETE ON retail_tou_tariff,retail_tou_rate TO yhcpower_runtime;')
    for n,country in [(120,'CN'),(220,'VN')]:
        sql(db,f"INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES('{uid(n)}','PRICE_AREA','GLOBAL',now(),'{uid(999)}'); INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES('{uid(n+1)}','{uid(n)}',1,'DRAFT','2020-01-01Z',now(),'{uid(999)}','1.0.0'); INSERT INTO price_area(release_id,price_area_code,display_name) VALUES('{uid(n+1)}','SYNTHETIC_{country}','SYNTHETIC'); INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES(gen_random_uuid(),'{uid(n+1)}','SYNTHETIC_SOURCE','synthetic://area'); INSERT INTO catalog_price_area_country VALUES('{uid(n)}','{country}'); UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='{uid(999)}' WHERE release_id='{uid(n+1)}';")
    port=subprocess.check_output(['docker','port',CONTAINER,'5432/tcp'],text=True).strip().split(':')[-1]
    yield db,f'postgresql://yhcpower_runtime@127.0.0.1:{port}/{db}'


def test_runtime_save_reload_publish_snapshot_and_atomic_rollback(database,tmp_path):
    db,dsn=database
    async def run():
        import asyncpg
        from yhcpower_platform.catalog_distribution.snapshot import read_formal_snapshot,restrict_snapshot
        repo=PostgresCatalogRepository(dsn); service=CatalogService(repo)
        connection=await asyncpg.connect(dsn)
        assert await connection.fetchval('SELECT current_user')=='yhcpower_runtime'
        await connection.close()
        d=data();draft=await service.create_draft('retail-tou-tariffs',request(d),uid(999),schema_version='2.0.0')
        rid=draft['release']['releaseId']
        d['seasons'][0]['tiers'][0]['allDayPrice']['value']='0.12345678901234567890'
        await service.update_draft('retail-tou-tariffs',rid,request(d),uid(999))
        loaded=(await repo.get(rid))[1]
        assert loaded['data']==d
        before=sql(db,'SELECT revision FROM catalog_formal_data_revision')
        # Inject a real database failure after release status/revision update.
        sql(db,"CREATE FUNCTION residential_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'SYNTHETIC_LATE_FAILURE'; END $$; CREATE TRIGGER zz_residential_test_fail AFTER UPDATE OF status ON catalog_release FOR EACH ROW EXECUTE FUNCTION residential_test_fail();")
        with pytest.raises(Exception,match='SYNTHETIC_LATE_FAILURE'):
            await service.publish('retail-tou-tariffs',rid,uid(999))
        assert sql(db,'SELECT revision FROM catalog_formal_data_revision')==before
        assert (await repo.get(rid))[1]==loaded
        sql(db,'DROP TRIGGER zz_residential_test_fail ON catalog_release; DROP FUNCTION residential_test_fail();')
        published=await service.publish('retail-tou-tariffs',rid,uid(999))
        assert int(sql(db,'SELECT revision FROM catalog_formal_data_revision'))>int(before)
        assert (await repo.get(rid))[1]==published
        selected=await service.select_residential_effective(country_code='CN',price_area_object_id=uid(120),scheme_code=d['schemeCode'],business_month='2025-05',voltage_kv='0.38')
        assert selected['record']==consumer(published)
        port=dsn.split('@')[1].split('/')[0]
        owner=await asyncpg.connect(f'postgresql://postgres@{port}/{db}')
        snapshot=await read_formal_snapshot(owner,include_country_index=True)
        scoped=restrict_snapshot(snapshot,country_code='CN',feature_codes=['RETAIL_TOU_TARIFF'])
        assert scoped['catalogs']['retail-tou-tariffs']['records']==[consumer(published)]
        from yhcpower_platform.catalog_distribution.artifacts import ArtifactStore
        from jsonschema import Draft202012Validator,FormatChecker
        store=ArtifactStore(tmp_path).scoped(scoped['contentScope'])
        manifest=store.publish(scoped,current_revision=lambda:snapshot['revision'])
        chunk=next(c for c in manifest['chunks'] if c['catalogType']=='retail-tou-tariffs')
        contents=json.loads(store.chunk(manifest['packageId'],chunk['chunkId']))
        assert contents['records']==[consumer(published)]
        validator=Draft202012Validator(json.loads((ROOT/'contracts/catalog/data-distribution/v3/schema.json').read_text()),format_checker=FormatChecker())
        validator.validate(manifest);validator.validate(contents)
        assert restrict_snapshot(snapshot,country_code='VN',feature_codes=['RETAIL_TOU_TARIFF'])['catalogs']['retail-tou-tariffs']['records']==[]
        await owner.close()
        assert sql(db,"SELECT has_table_privilege('yhcpower_runtime','catalog_release','DELETE')")=='f'
        with pytest.raises(Exception,match='RESIDENTIAL_PUBLISHED_IMMUTABLE'):
            c=await asyncpg.connect(dsn)
            try:await c.execute('DELETE FROM residential_tariff WHERE release_id=$1',UUID(rid))
            finally:await c.close()
    asyncio.run(run())


def test_runtime_correction_preserves_history_and_rolls_back_all_replacements(database):
    db,dsn=database
    async def run():
        import asyncpg
        repo=PostgresCatalogRepository(dsn);service=CatalogService(repo)
        d=data();d['schemeCode']='SYNTHETIC_CORRECTION'
        # Historical shared reference unavailable remains a warning.
        d['priceAreaReleaseId']=uid(666)
        draft=await service.create_draft('retail-tou-tariffs',request(d),uid(999),schema_version='2.0.0')
        first=await service.publish('retail-tou-tariffs',draft['release']['releaseId'],uid(999))
        copied=await service.copy_to_draft('retail-tou-tariffs',first['release']['releaseId'],uid(999))
        d['effectiveFromMonth']='2026-10';d['effectiveToMonthExclusive']='2026-11'
        d['seasons'][0]['tiers'][0]['allDayPrice']['value']='0'
        await service.update_draft('retail-tou-tariffs',copied['release']['releaseId'],request(d),uid(999))
        before=sql(db,'SELECT revision FROM catalog_formal_data_revision')
        before_records=await repo.list('retail-tou-tariffs')
        sql(db,"CREATE FUNCTION residential_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status='PUBLISHED' THEN RAISE EXCEPTION 'SYNTHETIC_REPLACEMENT_FAILURE'; END IF; RETURN NEW; END $$; CREATE TRIGGER zz_residential_test_fail AFTER UPDATE OF status ON catalog_release FOR EACH ROW EXECUTE FUNCTION residential_test_fail();")
        with pytest.raises(Exception,match='SYNTHETIC_REPLACEMENT_FAILURE'):
            await service.publish('retail-tou-tariffs',copied['release']['releaseId'],uid(999))
        assert sql(db,'SELECT revision FROM catalog_formal_data_revision')==before
        assert await repo.list('retail-tou-tariffs')==before_records
        sql(db,'DROP TRIGGER zz_residential_test_fail ON catalog_release; DROP FUNCTION residential_test_fail();')
        await service.publish('retail-tou-tariffs',copied['release']['releaseId'],uid(999))
        assert await repo.get(first['release']['releaseId']) is None
        records=[]
        for day in ['2026-09','2026-10','2026-10','2026-11']:
            records.append((await service.select_residential_effective(country_code='CN',price_area_object_id=uid(120),scheme_code=d['schemeCode'],business_month=day,voltage_kv='0.22'))['record'])
        assert [r['data']['seasons'][0]['tiers'][0]['allDayPrice']['value'] for r in records]==['0.0000','0','0','0.0000']
        assert [r['data']['effectiveToMonthExclusive'] for r in records]==['2026-10','2026-11','2026-11',None]
        assert records[0]['release']['releaseId']!=records[1]['release']['releaseId']!=records[3]['release']['releaseId']
        assert sql(db,"SELECT count(*) FROM catalog_release WHERE status='INACTIVE'")=='0'
        assert sql(db,'SELECT count(*) FROM catalog_retail_tou_delete_ticket')=='0'
        c=await asyncpg.connect(dsn)
        try:
            with pytest.raises(Exception,match='permission denied'):
                await c.execute('INSERT INTO catalog_retail_tou_delete_ticket VALUES(txid_current(),$1,$2)',UUID(first['release']['releaseId']),UUID(first['release']['objectId']))
            with pytest.raises(Exception,match='RESIDENTIAL_DRAFT_REQUIRED'):
                await c.execute('SELECT catalog_publish_residential($1,$2::uuid[],$3::uuid[],$4,now())',UUID(records[1]['release']['releaseId']),[UUID(records[0]['release']['releaseId'])],[],UUID(uid(999)))
        finally:await c.close()
    asyncio.run(run())


def test_all_review_values_match_runtime_selection_and_distribution(database,tmp_path):
    db,dsn=database
    async def run():
        import asyncpg
        from yhcpower_platform.catalog_distribution.snapshot import read_formal_snapshot,restrict_snapshot
        from yhcpower_platform.catalog_distribution.artifacts import ArtifactStore
        samples=json.loads((ROOT/'tests/fixtures/residential/review-samples.json').read_text())['records']
        repo=PostgresCatalogRepository(dsn);service=CatalogService(repo);published=[]
        for sample in samples:
            draft=await service.create_draft('retail-tou-tariffs',request(sample),uid(999),schema_version='2.0.0')
            value=await service.publish('retail-tou-tariffs',draft['release']['releaseId'],uid(999))
            assert (await repo.get(value['release']['releaseId']))[1]['data']==sample
            selection=await service.select_residential_effective(country_code=sample['countryCode'],price_area_object_id=sample['priceAreaObjectId'],scheme_code=sample['schemeCode'],business_month=sample['effectiveFromMonth'],voltage_kv='0.22')
            assert selection['record']==consumer(value)
            published.append(value)
        import httpx
        from yhcpower_platform.main import create_app
        from yhcpower_platform.settings import Settings
        context=json.loads((ROOT/'tests/fixtures/catalog-access-behavior.json').read_text())['cases'][0]['input']['context']
        context['grants']=[{'grantRef':'TEST:residential','countryCodes':['CN','VN'],'featureCodes':['RETAIL_TOU_TARIFF'],'operations':['READ'],'scope':{'scopeType':'GLOBAL','ownerOemId':None}}]
        app=create_app(settings=Settings(environment='dev',version_manifest_path=tmp_path/'unused.json'),catalog_repository=repo,catalog_access_provider=lambda _:context,catalog_access_test_mode=True)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://isolated-test') as client:
            for value in published:
                d=value['data']
                response=await client.get('/api/v2/catalog/retail-tou-tariffs/residential/effective',params={'countryCode':d['countryCode'],'priceAreaObjectId':d['priceAreaObjectId'],'schemeCode':d['schemeCode'],'businessMonth':d['effectiveFromMonth'],'voltageKv':'0.22'})
                assert response.status_code==200,response.text
                assert response.json()['record']==consumer(value)
                exact=await client.get('/api/v1/catalog/retail-tou-tariffs/'+value['release']['releaseId'])
                assert exact.status_code==200,exact.text
                assert exact.json()['record']==consumer(value)
        port=dsn.split('@')[1].split('/')[0];owner=await asyncpg.connect(f'postgresql://postgres@{port}/{db}')
        try:snapshot=await read_formal_snapshot(owner,include_country_index=True)
        finally:await owner.close()
        for country in ['CN','VN']:
            scoped=restrict_snapshot(snapshot,country_code=country,feature_codes=['RETAIL_TOU_TARIFF'])
            store=ArtifactStore(tmp_path/country).scoped(scoped['contentScope'])
            manifest=store.publish(scoped,current_revision=lambda:snapshot['revision'])
            actual=[]
            for chunk in manifest['chunks']:
                if chunk['catalogType']=='retail-tou-tariffs':actual.extend(json.loads(store.chunk(manifest['packageId'],chunk['chunkId']))['records'])
            for value in published:
                if value['data']['countryCode']==country:assert consumer(value) in actual
                else:assert consumer(value) not in actual
    asyncio.run(run())


def test_industrial_v1_still_publishes_and_selects_on_runtime(database):
    _,dsn=database
    async def run():
        from test_vietnam_retail_tariff import request as industrial_request
        from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest
        repo=PostgresCatalogRepository(dsn);service=CatalogService(repo)
        payload=industrial_request().model_dump(by_alias=True,mode='json')
        payload['data'].update(priceAreaObjectId=uid(220),priceAreaReleaseId=uid(221))
        payload['data']['rates'][0]['energyPrice']='1234.5678'
        payload['sourceRefs'][0].update(sourceTypeCode='SYNTHETIC_SOURCE',locator='synthetic://industrial-v1-regression')
        draft=await service.create_draft('retail-tou-tariffs',CatalogDraftRequest.model_validate(payload),uid(999))
        published=await service.publish('retail-tou-tariffs',draft['release']['releaseId'],uid(999))
        selected=await service.select_retail_tou_effective(country_code='VN',price_area_object_id=uid(220),billing_period='2025-07',use_purpose='PRODUCTION',voltage_band='LT_6_KV')
        assert selected['record']==consumer(published)
        assert {r['tierCode']:r['energyPrice'] for r in selected['record']['data']['rates']}['PEAK']=='1234.5678'
    asyncio.run(run())


def test_month_normalization_next_policy_and_pending_windows_on_runtime(database):
    _,dsn=database
    async def run():
        from test_residential_month_rules import month_request
        from yhcpower_platform.catalog_runtime.models import CatalogRuntimeError
        repo=PostgresCatalogRepository(dsn);service=CatalogService(repo)
        def payload(start,end=None,record_id='SYNTHETIC_A'):
            req=month_request(start,end,record_id);req.data['schemeCode']='SYNTHETIC_MONTH_RULES';return req
        future=await service.create_draft('retail-tou-tariffs',payload('2025-05-10'),uid(999),schema_version='2.0.0')
        future=await service.publish('retail-tou-tariffs',future['release']['releaseId'],uid(999))
        older=await service.copy_to_draft('retail-tou-tariffs',future['release']['releaseId'],uid(999))
        await service.update_draft('retail-tou-tariffs',older['release']['releaseId'],payload('2012-07-01'),uid(999))
        older=await service.publish('retail-tou-tariffs',older['release']['releaseId'],uid(999))
        assert older['data']['effectiveFromMonth']=='2023-01'
        assert older['data']['effectiveToMonthExclusive']=='2025-05'
        assert older['release']['businessEndMonth']=='2025-05'
        assert older['release']['validTo']=='2025-05-01T00:00:00Z'
        assert (await repo.get(future['release']['releaseId']))[1]==future
        for month,expected in [('2025-04',older),('2025-05',future)]:
            selected=await service.select_residential_effective(country_code='CN',price_area_object_id=uid(120),business_month=month,scheme_code='SYNTHETIC_MONTH_RULES',voltage_kv='0.22')
            assert selected['record']==consumer(expected)
            assert 'sourceNotes' not in selected['record']['data']
        pending=await service.copy_to_draft('retail-tou-tariffs',future['release']['releaseId'],uid(999))
        await service.update_draft('retail-tou-tariffs',pending['release']['releaseId'],payload('2025-05-25',record_id='SYNTHETIC_DIFFERENT_POLICY'),uid(999))
        with pytest.raises(CatalogRuntimeError,match='same month'):
            await service.publish('retail-tou-tariffs',pending['release']['releaseId'],uid(999))
        empty=await service.create_draft('retail-tou-tariffs',payload('2025-06-04','2025-06-10','SYNTHETIC_EMPTY'),uid(999),schema_version='2.0.0')
        with pytest.raises(CatalogRuntimeError):await service.publish('retail-tou-tariffs',empty['release']['releaseId'],uid(999))
        for record in [pending,empty]:assert (await repo.get(record['release']['releaseId']))[1]['release']['status']=='DRAFT'
        import asyncpg
        unplanned=await service.copy_to_draft('retail-tou-tariffs',future['release']['releaseId'],uid(999))
        await service.update_draft('retail-tou-tariffs',unplanned['release']['releaseId'],payload(None),uid(999))
        connection=await asyncpg.connect(dsn)
        try:
            with pytest.raises(Exception,match='RESIDENTIAL_NEXT_POLICY_REQUIRED'):
                await connection.execute('SELECT catalog_publish_residential($1,$2::uuid[],$3::uuid[],$4,now())',UUID(unplanned['release']['releaseId']),[UUID(older['release']['releaseId']),UUID(future['release']['releaseId'])],[],UUID(uid(999)))
        finally:await connection.close()
    asyncio.run(run())
