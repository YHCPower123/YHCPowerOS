"""Opt-in owned PostgreSQL only: no external DSN or existing database accepted."""
import asyncio
from datetime import datetime
import json
import os
from pathlib import Path
import subprocess
import time
from uuid import UUID, uuid4

import pytest

from test_geo_review_repair import legacy_service
from test_country_catalog import record, uid
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository

pytestmark = pytest.mark.skipif(os.environ.get('YHC_GEO_REPAIR_PG') != '1', reason='owned PostgreSQL opt-in')
ROOT = Path(__file__).resolve().parents[3]


@pytest.fixture(scope='module')
def database():
    name = 'yhc-geo-repair-test-'+uuid4().hex[:10]
    def docker(*args, input=None):
        result = subprocess.run(['docker', *args], input=input, text=True, capture_output=True)
        assert result.returncode == 0, result.stderr
        return result.stdout.strip()
    endpoint = docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}')
    assert endpoint.startswith('unix:///') and not any(os.environ.get(k) for k in ['DOCKER_HOST','DOCKER_CONTEXT'])
    container = docker('run', '-d', '--name', name, '--tmpfs', '/var/lib/postgresql/data:rw',
                       '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-p', '127.0.0.1::5432', 'postgres:17-alpine')
    try:
        for _ in range(60):
            if subprocess.run(['docker','exec',container,'pg_isready','-h','127.0.0.1','-U','postgres'],capture_output=True).returncode == 0:
                break
            time.sleep(.1)
        def sql(value): return docker('exec','-i',container,'psql','-U','postgres','-v','ON_ERROR_STOP=1','-qAt',input=value)
        sql('CREATE ROLE yhcpower_app; CREATE ROLE yhcpower_runtime;')
        for path in sorted((ROOT/'database/postgres/migrations').glob('*.up.sql')):
            if int(path.name[:6]) not in [*range(1,41),42]: continue
            sql(path.read_text())
            if path.name.startswith('000010'): sql('ALTER TABLE catalog_ui_generation OWNER TO yhcpower_app;')
            if path.name.startswith('000016'):
                sql("DO $$ DECLARE t record; BEGIN FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',t.tablename); END LOOP; END $$;")
        # Migrations run as the disposable owner here, so production bootstrap's
        # default grants do not apply. Grant only its existing GEO read subset;
        # boundary/country/absence SELECT grants come from migrations 22/32/38.
        sql('GRANT SELECT ON catalog_object,catalog_release,catalog_release_source,admin_region,'
            'region_default_path,grid_area,region_grid_binding,price_area,region_price_area_binding,'
            'region_price_area_binding_v2,region_resource_binding TO yhcpower_runtime;')
        port = docker('port',container,'5432/tcp').split(':')[-1]
        dsn = f'postgresql://postgres@127.0.0.1:{port}/postgres'
        asyncio.run(seed(dsn))
        yield dsn
    finally:
        docker('rm','-f',container)


async def seed(dsn):
    import asyncpg
    service = await legacy_service()
    rows = await service.repository.list('geo-grid')
    for i in range(3771-len(rows)):
        rows.append(record('ADMIN_REGION',50000+i,60000+i,dict(regionCode=f'SYNTHETIC_{i}',
            displayName=f'SYNTHETIC district {i}',level='COUNTY',parentRegionReleaseId=uid(130),active=True)))
    c = await asyncpg.connect(dsn)
    try:
        # Reproduce existing historical states in an owned disposable fixture only.
        async with c.transaction():
            tables = ['catalog_object','catalog_release','catalog_release_source','catalog_release_business_month',
                      'admin_region','price_area','region_price_area_binding_v2']
            for table in tables: await c.execute(f'ALTER TABLE {table} DISABLE TRIGGER USER')
            for row in rows:
                r,d=row['release'],row['data']
                await c.execute('INSERT INTO catalog_object VALUES($1,$2,$3,NULL,now(),$4) ON CONFLICT DO NOTHING',UUID(r['objectId']),r['categoryCode'],r['scopeType'],UUID(uid(901)))
                await c.execute("INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,published_at,published_by,schema_version) VALUES($1,$2,$3,$4,$5,$6,now(),$7,now(),$7,$8)",
                    UUID(r['releaseId']),UUID(r['objectId']),r['version'],r['status'],datetime.fromisoformat(r['validFrom'].replace('Z','+00:00')),
                    None if not r['validTo'] else datetime.fromisoformat(r['validTo'].replace('Z','+00:00')),UUID(uid(901)),r['schemaVersion'])
                for source in r['sourceRefs']:
                    await c.execute('INSERT INTO catalog_release_source VALUES($1,$2,$3,$4,$5,$6)',UUID(source['sourceId']),UUID(r['releaseId']),source['sourceTypeCode'],source['locator'],source.get('version'),source.get('sha256'))
                if r.get('businessMonth'):
                    await c.execute('INSERT INTO catalog_release_business_month(release_id,business_month,business_end_month,stopped_from_month) VALUES($1,$2,$3,$4)',UUID(r['releaseId']),r['businessMonth'],r.get('businessEndMonth'),r.get('stoppedFromMonth'))
                if r['categoryCode']=='ADMIN_REGION':
                    await c.execute('INSERT INTO admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active) VALUES($1,$2,$3,$4,$5,$6)',UUID(r['releaseId']),d['regionCode'],d['displayName'],d['level'],UUID(d['parentRegionReleaseId']) if d['parentRegionReleaseId'] else None,d['active'])
                elif r['categoryCode']=='PRICE_AREA':
                    await c.execute('INSERT INTO price_area VALUES($1,$2,$3)',UUID(r['releaseId']),d['priceAreaCode'],d['displayName'])
                else:
                    await c.execute('INSERT INTO region_price_area_binding_v2 VALUES($1,$2,NULL,$3,$4,$5)',UUID(r['releaseId']),UUID(d['regionObjectId']),UUID(d['priceAreaObjectId']),d['coverageType'],d['isDefault'])
            for table in tables: await c.execute(f'ALTER TABLE {table} ENABLE TRIGGER USER')
            for area,country in [(11,'CN'),(12,'VN'),(13,'CN')]:
                await c.execute('INSERT INTO catalog_price_area_country VALUES($1,$2)',UUID(uid(area)),country)
    finally: await c.close()


class CountedConnection:
    def __init__(self, connection): self.connection=connection; self.selects=0
    def __getattr__(self, name): return getattr(self.connection,name)
    async def fetch(self,*args): self.selects+=1; return await self.connection.fetch(*args)
    async def fetchrow(self,*args): self.selects+=1; return await self.connection.fetchrow(*args)
    async def fetchval(self,*args): self.selects+=1; return await self.connection.fetchval(*args)
    async def close(self): pass


def test_bulk_geo_is_exact_and_bounded(database):
    async def run():
        import asyncpg
        raw=await asyncpg.connect(database); c=CountedConnection(raw)
        repo=PostgresCatalogRepository(database)
        async def connection(): return c
        repo._connection=connection
        try:
            start=time.perf_counter()
            rows=await c.fetch('SELECT cr.*,co.category_code,co.scope_type,co.owner_oem_id FROM catalog_release cr JOIN catalog_object co USING(object_id) ORDER BY cr.object_id,cr.version,cr.release_id')
            scalar=[await repo._hydrate(c,row) for row in rows]
            before=dict(rows=len(rows),selects=c.selects,seconds=time.perf_counter()-start)
            c.selects=0; start=time.perf_counter()
            bulk=await repo.list('geo-grid')
            after=dict(rows=len(bulk),selects=c.selects,seconds=time.perf_counter()-start)
            print(json.dumps(dict(scalar=before,bulk=after)))
            assert bulk == scalar
            assert c.selects <= 10
        finally: await raw.close()
    asyncio.run(run())


def test_twelve_months_share_snapshot_and_next_request_sees_publication(database):
    async def run():
        import asyncpg
        from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest
        from yhcpower_platform.catalog_runtime.service import CatalogService
        raw=await asyncpg.connect(database); c=CountedConnection(raw)
        repo=PostgresCatalogRepository(database)
        async def connection(): return c
        repo._connection=connection
        service=CatalogService(repo)
        try:
            # Exercise a non-owner runtime role for every new SELECT.
            await raw.execute('SET ROLE yhcpower_runtime')
            assert await raw.fetchval('SELECT current_user') == 'yhcpower_runtime'
            assert not await raw.fetchval("SELECT rolsuper FROM pg_roles WHERE rolname=current_user")
            assert not await raw.fetchval("SELECT has_table_privilege(current_user,'catalog_release','DELETE')")
            months=[f'2026-{i:02d}' for i in range(1,13)]
            started=time.perf_counter()
            result=await service.resolve_price_area_months(months,country_code='CN',province_object_id=uid(2),
                city_object_id=uid(30),county_object_id=None,grid_area_object_id=None)
            print(json.dumps(dict(annualMonths=len(result['months']),selects=c.selects,seconds=time.perf_counter()-started)))
            assert c.selects <= 12
            assert [m['priceAreaObjectId'] for m in result['months']] == [uid(11)]*7+[uid(13)]*5
            # Compare every returned field with the unchanged single-month path
            # using the same real runtime role and persisted synthetic records.
            reader = CatalogService(await repo.read_geo_snapshot())
            expected = [{'businessMonth': month, **await reader.resolve_price_area(country_code='CN',
                province_object_id=uid(2), city_object_id=uid(30), county_object_id=None, grid_area_object_id=None,
                business_month=month, effective_at=month+'-01T00:00:00Z')} for month in months]
            assert result == {'countryCode': 'CN', 'months': expected}
            await raw.execute('RESET ROLE')
            request=CatalogDraftRequest.model_validate(dict(categoryCode='ADMIN_REGION',objectId=None,
                scopeType='GLOBAL',ownerOemId=None,validFrom='2026-01-01T00:00:00Z',validTo=None,
                sourceRefs=[dict(sourceId=uid(8888),sourceTypeCode='SYNTHETIC_SOURCE',locator='synthetic://fresh-publication')],
                data=dict(regionCode='SYNTHETIC_FRESH',displayName='SYNTHETIC fresh publication',level='PROVINCE',parentRegionReleaseId=uid(101),active=True)))
            draft=await service.create_draft('geo-grid',request,uid(901))
            await service.publish('geo-grid',draft['release']['releaseId'],uid(901))
            latest=await service.list_published_geo_options('CN','2026-08-01T00:00:00Z',business_month='2026-08')
            assert any(r['regionCode']=='SYNTHETIC_FRESH' for r in latest['regions'])
        finally: await raw.close()
    asyncio.run(run())
