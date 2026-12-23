"""Owned tmpfs PG only: bounded read parity, runtime privileges and no DB mutation."""
import asyncio
from copy import deepcopy
import os
from uuid import UUID,uuid4
import pytest

from test_catalog_scoped_read_postgres import owned_database,seed
from test_residential_tariff import data,request,uid
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService
from yhcpower_platform.catalog_distribution.snapshot import read_formal_snapshot,restrict_snapshot
from yhcpower_platform.catalog_distribution.projection import project_snapshot
from yhcpower_platform.catalog_distribution.cli import build
from yhcpower_platform.catalog_distribution.artifacts import ArtifactStore
from test_catalog_business_projection import validator

pytestmark=pytest.mark.skipif(os.environ.get('YHC_RESIDENTIAL_IMPORT_PG')!='1',reason='owned PG opt-in')

def test_scoped_business_snapshot_and_builder_match_full_legacy_runtime(owned_database,tmp_path,monkeypatch):
    async def run():
        import asyncpg
        owner=await asyncpg.connect(owned_database)
        try:
            await seed(owner)
            # seed() has CN area 11 and VN area 12. Test values are SYNTHETIC.
            writer=CatalogService(PostgresCatalogRepository(owned_database))
            for country,n in [('CN',11),('VN',12)]:
                d=data(country);d.update(priceAreaObjectId=uid(n),priceAreaReleaseId=uid(n+100))
                req=request(d);req=req.model_copy(update={'source_refs':(req.source_refs[0].model_copy(update={'source_id':uuid4()}),)})
                draft=await writer.create_draft('retail-tou-tariffs',req,uid(901),schema_version='2.0.0')
                await writer.publish('retail-tou-tariffs',draft['release']['releaseId'],uid(901))
            # Existing historical test role needs SELECT on industry tables to read a full package.
            await owner.execute('GRANT SELECT ON schema_migration,tou_price_area_source,catalog_current_absence,catalog_tou_monthly_stop,tou_v4_boundary,tou_plan,tou_period,tou_plan_v2,tou_period_v2,tou_plan_v3,tou_period_v3,tou_plan_v4,tou_period_v4,proxy_tariff,proxy_tariff_rate,proxy_tariff_v2,proxy_tariff_rate_v2,proxy_tariff_component_v2,proxy_tariff_v3,proxy_tariff_rate_v3,proxy_tariff_component_v3,proxy_tariff_v22_detail,retail_tou_tariff,retail_tou_rate TO yhcpower_runtime')
            url=owned_database.replace('postgresql://postgres@','postgresql://yhcpower_runtime@')
            runtime=await asyncpg.connect(url)
            try:
                assert not await runtime.fetchval('SELECT rolsuper FROM pg_roles WHERE rolname=current_user')
                assert not await runtime.fetchval("SELECT has_table_privilege(current_user,'catalog_release','DELETE')")
                full=await read_formal_snapshot(runtime,include_country_index=True)
                before=await runtime.fetchval('SELECT revision FROM catalog_formal_data_revision WHERE singleton')
                from yhcpower_platform.catalog_distribution import snapshot as module
                hydrate=module._hydrate_record;seen=[]
                async def counted(c,row):
                    seen.append((row['category_code'],str(row['release_id'])))
                    return await hydrate(c,row)
                monkeypatch.setattr(module,'_hydrate_record',counted)
                for country in ['CN','VN']:
                    scope=dict(country_code=country,feature_codes=['RETAIL_TOU_TARIFF'])
                    seen.clear()
                    bounded=await read_formal_snapshot(runtime,include_country_index=True,**scope)
                    assert len([x for x in seen if x[0]=='RETAIL_TOU_TARIFF'])==1
                    expected=restrict_snapshot(full,**scope)
                    assert restrict_snapshot(bounded,**scope)==expected
                    manifest=await build(url,tmp_path,projection='business-1',**scope)
                    store=ArtifactStore(tmp_path).for_projection('business-1').scoped(expected['contentScope'])
                    import json
                    records=json.loads(store.chunk(manifest['packageId'],'retail-tou-tariffs.json'))['records']
                    assert records==project_snapshot(expected)['catalogs']['retail-tou-tariffs']['records']
                    validator().validate(manifest)
                    assert all(r['data']['countryCode']==country for r in records)
                assert await runtime.fetchval('SELECT revision FROM catalog_formal_data_revision WHERE singleton')==before
                assert await read_formal_snapshot(runtime,include_country_index=True)==full
            finally:await runtime.close()
        finally:await owner.close()
    asyncio.run(run())
