import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {test} from 'node:test';
const migrations = new URL('../../database/postgres/migrations/', import.meta.url);
function docker(args,input){const r=spawnSync('docker',args,{input,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();}
test('actual runtime role can write explicit months and rollback without owner substitution',async()=>{
 const name='yh-stage2-runtime-'+randomUUID();
 const sql=q=>docker(['exec','-i',name,'psql','-U','postgres','-d','catalog_test','-v','ON_ERROR_STOP=1','-qAt'],q);
 try{
  docker(['run','-d','--name',name,'--tmpfs','/var/lib/postgresql/data','-p','127.0.0.1::5432','-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_DB=catalog_test','postgres:17-alpine']);
  for(let n=0;n<40;n++){const r=spawnSync('docker',['exec',name,'pg_isready','-h','127.0.0.1','-U','postgres'],{encoding:'utf8'});if(r.status===0)break;await new Promise(r=>setTimeout(r,250));}
  sql('CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;');
  for(const f of readdirSync(migrations).filter(f=>f.endsWith('.up.sql')).sort()){
   if(f.startsWith('000040'))sql(`
    INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES('00000000-0000-4000-8000-000000005001','ADMIN_REGION','GLOBAL',now(),'00000000-0000-4000-8000-000000000999');
    INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES('00000000-0000-4000-8000-000000005101','00000000-0000-4000-8000-000000005001',1,'DRAFT','2031-01-01Z',now(),'00000000-0000-4000-8000-000000000999','1.0.0');
    INSERT INTO admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active)
      VALUES('00000000-0000-4000-8000-000000005101','YZ','Synthetic upgrade sentinel','COUNTRY',NULL,true);
    INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES('00000000-0000-4000-8000-000000005201','00000000-0000-4000-8000-000000005101','SYNTHETIC_SOURCE','synthetic://upgrade-sentinel');
    UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='00000000-0000-4000-8000-000000000999'
      WHERE release_id='00000000-0000-4000-8000-000000005101';
   `);
   if(f.startsWith('000040')){
    const rejected=spawnSync('docker',['exec','-i',name,'psql','-U','postgres','-d','catalog_test','-v','ON_ERROR_STOP=1','-qAt'],{encoding:'utf8',input:`BEGIN;
      INSERT INTO catalog_current_absence(absence_id,category_code,scope_type,business_key,valid_from,deleted_release_id,deleted_by)
      VALUES('00000000-0000-4000-8000-000000005901','ADMIN_REGION','GLOBAL','{"regionCode":"YZ"}','2031-09-17T12:34:00Z','00000000-0000-4000-8000-000000005101','00000000-0000-4000-8000-000000000999');
      `+readFileSync(new URL(f,migrations),'utf8')});
    assert.notEqual(rejected.status,0);
    assert.match(rejected.stderr,/GEO_GAP_MONTH_UNNORMALIZED:00000000-0000-4000-8000-000000005901/);
    assert.equal(sql("SELECT count(*) FROM schema_migration WHERE version LIKE '000040%'"),'0');
    assert.equal(sql("SELECT count(*) FROM catalog_current_absence WHERE absence_id='00000000-0000-4000-8000-000000005901'"),'0');
    // Known canonical old stop-gap survives the actual upgrade unchanged.
    sql(`INSERT INTO catalog_current_absence(absence_id,category_code,scope_type,business_key,valid_from,deleted_release_id,deleted_by,reason)
      VALUES('00000000-0000-4000-8000-000000005902','ADMIN_REGION','GLOBAL','{"regionCode":"YZ"}','2031-09-01T00:00:00Z','00000000-0000-4000-8000-000000005101','00000000-0000-4000-8000-000000000999','STOPPED');`);
   }
   sql(readFileSync(new URL(f,migrations),'utf8'));
   if(f.startsWith('000010'))sql('ALTER TABLE catalog_ui_generation OWNER TO yhcpower_app');
   if(f.startsWith('000016'))sql("DO $$ DECLARE t record; BEGIN FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',t.tablename); END LOOP; END $$");
  }
  assert.equal(sql("SELECT reason FROM catalog_current_absence WHERE absence_id='00000000-0000-4000-8000-000000005902'"),'STOPPED');
  assert.equal(sql("SELECT display_name FROM admin_region JOIN catalog_release USING(release_id) WHERE region_code='YZ' AND status='PUBLISHED'"),'Synthetic upgrade sentinel');
  assert.equal(sql("SELECT has_table_privilege('yhcpower_runtime','catalog_release_business_month','INSERT')"),'t');
  // Only the existing draft-release access required by the month guard. Do not
  // run the production bootstrap's broad ALL TABLES grant in this isolated test.
  sql('GRANT SELECT,UPDATE ON public.catalog_release TO yhcpower_runtime;');
  sql("INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES('00000000-0000-4000-8000-000000000001','PRICE_AREA','GLOBAL',now(),'00000000-0000-4000-8000-000000000999'); INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES('00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001',1,'DRAFT',now(),now(),'00000000-0000-4000-8000-000000000999','1.0.0');");
  assert.equal(sql("BEGIN; SET LOCAL ROLE yhcpower_runtime; SELECT current_user; INSERT INTO catalog_release_business_month(release_id,business_month) VALUES('00000000-0000-4000-8000-000000000101','2031-07'); UPDATE catalog_release_business_month SET business_month='2031-08' WHERE release_id='00000000-0000-4000-8000-000000000101'; DELETE FROM catalog_release_business_month WHERE release_id='00000000-0000-4000-8000-000000000101'; ROLLBACK;"),'yhcpower_runtime');
  assert.equal(sql('SELECT count(*) FROM catalog_release_business_month'),'0');
  // Actual runtime draft/save/publication, with an explicit maintenance table
  // allowlist and no DELETE grant on catalog objects, payloads or releases.
  sql('GRANT SELECT,INSERT,UPDATE ON public.catalog_object,public.catalog_release,public.catalog_release_source,public.price_area TO yhcpower_runtime;');
  sql('GRANT SELECT ON public.region_price_area_binding_v2,public.tou_plan_v3,public.tou_plan_v4,public.catalog_current_absence TO yhcpower_runtime;');
  sql("BEGIN; SET LOCAL ROLE yhcpower_runtime; INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES('00000000-0000-4000-8000-000000000002','PRICE_AREA','GLOBAL',now(),'00000000-0000-4000-8000-000000000999'); INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000002',1,'DRAFT',now(),now(),'00000000-0000-4000-8000-000000000999','1.0.0'); INSERT INTO price_area(release_id,price_area_code,display_name) VALUES('00000000-0000-4000-8000-000000000102','TEST_RUNTIME','Synthetic runtime area'); INSERT INTO catalog_release_business_month(release_id,business_month) VALUES('00000000-0000-4000-8000-000000000102','2031-07'); UPDATE catalog_release_business_month SET business_month='2031-08' WHERE release_id='00000000-0000-4000-8000-000000000102'; COMMIT;");
  sql("SET ROLE yhcpower_runtime; INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES('00000000-0000-4000-8000-000000000202','00000000-0000-4000-8000-000000000102','SYNTHETIC_SOURCE','synthetic://runtime-test');");
  sql("BEGIN; SET LOCAL ROLE yhcpower_runtime; UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='00000000-0000-4000-8000-000000000999' WHERE release_id='00000000-0000-4000-8000-000000000102'; COMMIT;");
  assert.equal(sql("SELECT business_month FROM catalog_release_business_month WHERE release_id='00000000-0000-4000-8000-000000000102'"),'2031-08');
  assert.equal(sql("SELECT has_table_privilege('yhcpower_runtime','catalog_release','DELETE')"),'f');
  const forbidden=spawnSync('docker',['exec','-i',name,'psql','-U','postgres','-d','catalog_test','-v','ON_ERROR_STOP=1','-qAt'],{encoding:'utf8',input:"SET ROLE yhcpower_runtime; DELETE FROM catalog_release_business_month WHERE release_id='00000000-0000-4000-8000-000000000102';"});
  assert.notEqual(forbidden.status,0);
  assert.match(forbidden.stderr,/BUSINESS_MONTH_IMMUTABLE/);
  const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
  sql(`INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
    ('${id(10)}','ADMIN_REGION','GLOBAL',now(),'${id(999)}'),('${id(11)}','ADMIN_REGION','GLOBAL',now(),'${id(999)}');
    INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES
    ('${id(110)}','${id(10)}',1,'DRAFT','2031-01-01Z',now(),'${id(999)}','1.0.0'),
    ('${id(111)}','${id(11)}',1,'DRAFT','2031-01-01Z',now(),'${id(999)}','1.0.0'),
    ('${id(112)}','${id(10)}',2,'DRAFT','2031-01-01Z',now(),'${id(999)}','1.0.0');
    INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES
    ('${id(210)}','${id(110)}','SYNTHETIC_SOURCE','synthetic://country'),
    ('${id(211)}','${id(111)}','SYNTHETIC_SOURCE','synthetic://province'),
    ('${id(212)}','${id(112)}','SYNTHETIC_SOURCE','synthetic://rename');
    INSERT INTO admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active) VALUES
    ('${id(110)}','ZZ','Synthetic old','COUNTRY',NULL,true),
    ('${id(111)}','ZZ_P','Synthetic province','PROVINCE','${id(110)}',true),
    ('${id(112)}','ZZ','Synthetic corrected','COUNTRY',NULL,true);
    UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${id(999)}' WHERE release_id IN ('${id(110)}','${id(111)}');`);
  const revisionBefore=sql('SELECT revision FROM catalog_formal_data_revision');
  sql(`INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES('${id(12)}','TOU_PLAN','GLOBAL',now(),'${id(999)}');
    INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES('${id(113)}','${id(12)}',1,'DRAFT','2031-01-01Z',now(),'${id(999)}','1.0.0');
    INSERT INTO tou_plan(release_id,region_release_id,display_name,user_category_code,voltage_level_code) VALUES('${id(113)}','${id(110)}','Pinned independent TOU','TEST_USER','TEST_VOLTAGE');`);
  sql(`BEGIN; SET LOCAL ROLE yhcpower_runtime; SELECT catalog_correct_geo_base('${id(110)}','${id(112)}','${id(999)}',now()); ROLLBACK;`);
  assert.equal(sql('SELECT revision FROM catalog_formal_data_revision'),revisionBefore);
  assert.equal(sql(`SELECT parent_region_release_id FROM admin_region WHERE release_id='${id(111)}'`),id(110));
  const secondWriteFailure=spawnSync('docker',['exec','-i',name,'psql','-U','postgres','-d','catalog_test','-v','ON_ERROR_STOP=1','-qAt'],{encoding:'utf8',input:`BEGIN; SET LOCAL ROLE yhcpower_runtime; SELECT catalog_correct_geo_base('${id(110)}','${id(112)}','${id(999)}',now()); SELECT 1/0; COMMIT;`});
  assert.notEqual(secondWriteFailure.status,0);
  assert.match(secondWriteFailure.stderr,/division by zero/);
  assert.equal(sql('SELECT revision FROM catalog_formal_data_revision'),revisionBefore);
  assert.equal(sql(`SELECT parent_region_release_id FROM admin_region WHERE release_id='${id(111)}'`),id(110));
  sql(`BEGIN; SET LOCAL ROLE yhcpower_runtime; SELECT catalog_correct_geo_base('${id(110)}','${id(112)}','${id(999)}',now()); COMMIT;`);
  assert.equal(sql(`SELECT count(*) FROM catalog_release WHERE release_id='${id(110)}'`),'0');
  assert.equal(sql(`SELECT parent_region_release_id FROM admin_region WHERE release_id='${id(111)}'`),id(112));
  assert.equal(sql(`SELECT count(*) FROM catalog_geo_base_delete_ticket`),'0');
  assert.equal(sql(`SELECT count(*) FROM catalog_current_absence WHERE category_code='ADMIN_REGION' AND deleted_release_id='${id(110)}'`),'0');
  assert.equal(sql(`SELECT region_release_id||':'||display_name FROM tou_plan WHERE release_id='${id(113)}'`),id(110)+':Pinned independent TOU');
  assert.equal(sql(`SET ROLE yhcpower_runtime; SELECT public.catalog_country_for_historical_region_release('${id(110)}')`),'ZZ');
  assert.equal(sql(`SELECT count(*) FROM catalog_release_business_month WHERE release_id='${id(112)}'`),'0');
  sql('GRANT SELECT ON public.admin_region,public.region_default_path,public.grid_area,public.region_grid_binding,public.region_price_area_binding,public.region_resource_binding TO yhcpower_runtime; GRANT SELECT,UPDATE ON public.catalog_formal_data_revision TO yhcpower_runtime; GRANT INSERT,UPDATE,DELETE ON public.admin_region,public.price_area TO yhcpower_runtime; GRANT DELETE ON public.catalog_release_source TO yhcpower_runtime;');
  const port=docker(['port',name,'5432/tcp']).split(':').at(-1);
  const application=spawnSync('python',['-c',`
import asyncio,os
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService
from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest
class RuntimeRepository(PostgresCatalogRepository):
 async def _connection(self):
  connection=await super()._connection()
  await connection.execute('SET ROLE yhcpower_runtime')
  assert await connection.fetchval('SELECT current_user')=='yhcpower_runtime'
  return connection
async def run():
 repository=RuntimeRepository(os.environ['YH_SYNTHETIC_TEST_DSN'])
 service=CatalogService(repository)
 draft=await service.copy_to_draft('geo-grid','${id(112)}','${id(999)}')
 payload=CatalogDraftRequest.model_validate(dict(categoryCode='ADMIN_REGION',objectId='${id(10)}',scopeType='GLOBAL',ownerOemId=None,validFrom=draft['release']['validFrom'],validTo=None,sourceRefs=draft['release']['sourceRefs'],data={**draft['data'],'displayName':'Runtime service correction'}))
 await service.update_draft('geo-grid',draft['release']['releaseId'],payload,'${id(999)}')
 published=await service.publish('geo-grid',draft['release']['releaseId'],'${id(999)}')
 assert published['data']['displayName']=='Runtime service correction'
 assert await repository.get('${id(112)}') is None
 assert await repository.get_historical_region_country('${id(112)}')=='ZZ'
 child=await repository.get('${id(111)}')
 assert child[1]['data']['parentRegionReleaseId']==published['release']['releaseId']
 area=await service.create_draft('geo-grid',CatalogDraftRequest.model_validate(dict(
   categoryCode='PRICE_AREA',countryCode='ZZ',objectId=None,scopeType='GLOBAL',ownerOemId=None,
   validFrom='2099-08-17T12:34:00Z',validTo=None,sourceRefs=draft['release']['sourceRefs'],
   data={'priceAreaCode':'RUNTIME_EXPLICIT_COUNTRY','displayName':'Synthetic runtime country capture'})), '${id(999)}')
 assert (await repository.get_price_area_countries())[area['release']['objectId']]=='ZZ'
 await service.publish('geo-grid',area['release']['releaseId'],'${id(999)}')
 bounded=await service.create_draft('geo-grid',CatalogDraftRequest.model_validate(dict(
   categoryCode='PRICE_AREA',countryCode='ZZ',objectId=None,scopeType='GLOBAL',ownerOemId=None,
   validFrom='2099-08-17T12:34:00Z',validTo=None,businessMonth='2031-06',businessEndMonth='2031-10',sourceRefs=draft['release']['sourceRefs'],
   data={'priceAreaCode':'RUNTIME_BOUNDED','displayName':'Synthetic explicit base window'})), '${id(999)}')
 await service.publish('geo-grid',bounded['release']['releaseId'],'${id(999)}')
 import asyncpg,json
 from uuid import UUID
 owned=await asyncpg.connect(os.environ['YH_SYNTHETIC_TEST_DSN'])
 try:
  await owned.execute('SET ROLE yhcpower_catalog_delete_owner')
  preview=json.loads(await owned.fetchval('SELECT catalog_geo_monthly_stop_preview($1::uuid,$2)',UUID(bounded['release']['releaseId']),'2031-09'))
  await owned.fetchval('SELECT catalog_stop_geo_monthly($1::uuid,$2,$3,$4::uuid)',UUID(bounded['release']['releaseId']),'2031-09',preview['fingerprint'],UUID('${id(999)}'))
 finally:
  await owned.close()
 correction=await service.copy_to_draft('geo-grid',bounded['release']['releaseId'],'${id(999)}')
 edit=CatalogDraftRequest.model_validate(dict(categoryCode='PRICE_AREA',objectId=bounded['release']['objectId'],scopeType='GLOBAL',ownerOemId=None,
  validFrom=correction['release']['validFrom'],validTo=None,sourceRefs=correction['release']['sourceRefs'],data={**correction['data'],'displayName':'Preserved bounded correction'}))
 await service.update_draft('geo-grid',correction['release']['releaseId'],edit,'${id(999)}')
 corrected=await service.publish('geo-grid',correction['release']['releaseId'],'${id(999)}')
 assert await repository.get(bounded['release']['releaseId']) is None
 assert corrected==(await repository.get(corrected['release']['releaseId']))[1]
 assert corrected['release']['businessMonth']=='2031-06'
 assert corrected['release']['businessEndMonth']=='2031-10'
 assert corrected['release']['stoppedFromMonth']=='2031-09'
 assert corrected['release']['validFrom']=='2099-08-17T12:34:00Z'
asyncio.run(run())
`],{encoding:'utf8',env:{...process.env,YH_SYNTHETIC_TEST_DSN:`postgresql://postgres@127.0.0.1:${port}/catalog_test`}});
  assert.equal(application.status,0,application.stderr);
  const areaRelease=sql("SELECT release_id FROM price_area WHERE price_area_code='RUNTIME_EXPLICIT_COUNTRY'");
  const stopPreview=JSON.parse(sql(`SET ROLE yhcpower_catalog_delete_owner; SELECT catalog_geo_monthly_stop_preview('${areaRelease}','2031-09')`));
  assert.equal(stopPreview.blocked,false,'technical year 2099 must not block explicit 2031 stop');
  sql(`SET ROLE yhcpower_catalog_delete_owner; SELECT catalog_stop_geo_monthly('${areaRelease}','2031-09','${stopPreview.fingerprint}','${id(999)}')`);
  assert.equal(sql(`SELECT reason FROM catalog_current_absence WHERE deleted_release_id='${areaRelease}'`),'STOPPED');
  const baseDelete=JSON.parse(sql(`SET ROLE yhcpower_catalog_delete_owner; SELECT catalog_geo_base_delete_preview('${areaRelease}')`));
  assert.equal(baseDelete.absenceValidFrom.slice(0,10),'0001-01-01','unmonthly base identity deletion must not inherit audit 2099');

 }finally{spawnSync('docker',['rm','-f',name],{encoding:'utf8'});}
});
