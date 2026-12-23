import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const names = [
  "000001_catalog_core_initial.up.sql", "000002_geo_grid_initial.up.sql", "000003_tou_period_initial.up.sql",
  "000004_proxy_tariff_initial.up.sql", "000005_catalog_import_review.up.sql", "000006_catalog_import_review_draft.up.sql",
  "000007_catalog_review_publication.up.sql", "000007_catalog_review_publication.down.sql",
  "000008_catalog_review_empty_values.up.sql", "000008_catalog_review_empty_values.down.sql",
  "000009_admin_region_hierarchy_publication.up.sql", "000009_admin_region_hierarchy_publication.down.sql",
];
const files = names.map((name) => new URL(`../../database/postgres/migrations/${name}`, import.meta.url));
const generationMigration = new URL("../../database/postgres/migrations/000010_catalog_ui_generation.up.sql", import.meta.url);
function docker(args, input, allowFailure=false){const result=spawnSync("docker",args,{cwd:root,encoding:"utf8",input,shell:false});if(!allowFailure&&result.status!==0)throw new Error(`${result.stdout}\n${result.stderr}`);return result;}
function sql(name,source,allowFailure=false){return docker(["exec","-i",name,"psql","-U","postgres","-d","catalog_test","-v","ON_ERROR_STOP=1","-qAt"],source,allowFailure);}
async function ready(name){for(let attempt=0;attempt<30;attempt+=1){if(docker(["exec",name,"pg_isready","-U","postgres","-d","catalog_test"],undefined,true).status===0)return;await wait(500);}throw new Error("PostgreSQL readiness timeout");}
const uid=(value)=>`00000000-0000-4000-8000-${String(value).padStart(12,"0")}`;

test("review publication migration adds typed v2 payloads and append-only lineage", async()=>{
  for(const file of files) assert.ok(existsSync(file),`missing migration: ${fileURLToPath(file)}`);
  const name=`yhcpower-review-publication-${randomUUID()}`;
  try{
    docker(["run","--detach","--name",name,"--tmpfs","/var/lib/postgresql/data","-e",`POSTGRES_PASSWORD=${randomBytes(18).toString("hex")}`,"-e","POSTGRES_DB=catalog_test","postgres:17-alpine"]);
    await ready(name);
    for(const file of files.slice(0,7))sql(name,readFileSync(file,"utf8"));
    assert.equal(sql(name,"SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename IN ('tou_plan_v2','tou_period_v2','proxy_tariff_v2','proxy_tariff_rate_v2','proxy_tariff_component_v2','catalog_review_publication','catalog_review_publication_release','catalog_review_issue_resolution');").stdout.trim(),"8");
    sql(name,readFileSync(files[8],"utf8"));
    assert.equal(sql(name,"SELECT count(*) FROM pg_constraint WHERE conrelid='tou_plan_v2'::regclass AND conname IN ('tou_plan_v2_applicable_cities_check','tou_plan_v2_applicable_user_categories_check','tou_plan_v2_applicable_user_types_check');").stdout.trim(),"0");
    sql(name,readFileSync(files[10],"utf8"));
    assert.equal(sql(name,"SELECT to_regclass('public.catalog_review_publication_candidate') IS NOT NULL;").stdout.trim(),"t");
    sql(name,`
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES('${uid(70)}','ADMIN_REGION','GLOBAL',now(),'${uid(9)}'),('${uid(72)}','TOU_PLAN','GLOBAL',now(),'${uid(9)}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES('${uid(71)}','${uid(70)}',1,'DRAFT',now(),now(),'${uid(9)}','1.0.0'),('${uid(73)}','${uid(72)}',1,'DRAFT',now(),now(),'${uid(9)}','2.0.0');
      INSERT INTO admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active)
      VALUES('${uid(71)}','CN','中国','COUNTRY',NULL,true);
      INSERT INTO tou_plan_v2(release_id,region_release_id,grid_area_release_id,display_name,applicable_cities,applicable_user_categories,applicable_user_types)
      VALUES('${uid(73)}','${uid(71)}',NULL,'empty approved TOU',ARRAY[]::text[],ARRAY[]::text[],ARRAY[]::text[]);
    `);
    sql(name,`UPDATE admin_region SET display_name='' WHERE release_id='${uid(71)}';`);
    const hierarchyDownBlocked=sql(name,readFileSync(files[11],"utf8"),true);
    assert.notEqual(hierarchyDownBlocked.status,0);
    assert.match(`${hierarchyDownBlocked.stdout}\n${hierarchyDownBlocked.stderr}`,/CATALOG_ADMIN_REGION_HIERARCHY_PUBLICATION_IN_USE/);
    sql(name,`UPDATE admin_region SET display_name='中国' WHERE release_id='${uid(71)}';`);
    sql(name,readFileSync(files[11],"utf8"));
    assert.equal(sql(name,"SELECT to_regclass('public.catalog_review_publication_candidate') IS NULL;").stdout.trim(),"t");
    sql(name,readFileSync(files[10],"utf8"));
    const emptyValuesDown=sql(name,readFileSync(files[9],"utf8"),true);
    assert.notEqual(emptyValuesDown.status,0);
    assert.match(`${emptyValuesDown.stdout}\n${emptyValuesDown.stderr}`,/CATALOG_REVIEW_EMPTY_VALUES_IN_USE/);
    sql(name,"TRUNCATE tou_plan_v2 CASCADE;");
    sql(name,readFileSync(files[9],"utf8"));
    assert.equal(sql(name,"SELECT count(*) FROM pg_constraint WHERE conrelid='tou_plan_v2'::regclass AND conname IN ('tou_plan_v2_applicable_cities_check','tou_plan_v2_applicable_user_categories_check','tou_plan_v2_applicable_user_types_check');").stdout.trim(),"3");
    sql(name,"TRUNCATE catalog_object CASCADE;");
    sql(name,`
      INSERT INTO catalog_import_batch(batch_id,source_manifest_sha256,importer_version,request_digest,status,summary_json,created_at,created_by,applied_at,applied_by)
      VALUES('${uid(1)}','${"a".repeat(64)}','test-v1','${"b".repeat(64)}','APPLIED','{}',now(),'${uid(9)}',now(),'${uid(9)}');
      INSERT INTO catalog_import_candidate(candidate_id,batch_id,target_catalog_type,target_category_code,source_asset_id,source_locator,source_version,source_sha256,source_record_key,province_code,classification,raw_payload,blocker_codes,issues_json,created_at,created_by)
      VALUES('${uid(2)}','${uid(1)}','tou-plans','TOU_PLAN','source','file:///source','v1','${"c".repeat(64)}','TOU:44:ALL','44','PENDING_REVIEW','{}','[]','[]',now(),'${uid(9)}');
      INSERT INTO catalog_review_publication(publication_id,candidate_id,candidate_revision,draft_revision,source_sha256,target_catalog_type,status,release_count,validation_sha256,published_at,published_by)
      VALUES('${uid(3)}','${uid(2)}',1,1,'${"c".repeat(64)}','tou-plans','PUBLISHED',0,'${"d".repeat(64)}',now(),'${uid(9)}');
      INSERT INTO catalog_review_issue_resolution(publication_id,candidate_id,candidate_revision,draft_revision,blocker_code,resolution_code,resolved_at,resolved_by)
      VALUES('${uid(3)}','${uid(2)}',1,1,'SOURCE_PARTIAL','ADMIN_ACCEPTED_PARTIAL_PUBLICATION',(SELECT published_at FROM catalog_review_publication WHERE publication_id='${uid(3)}'),(SELECT published_by FROM catalog_review_publication WHERE publication_id='${uid(3)}'));
    `);
    assert.notEqual(sql(name,`UPDATE catalog_review_publication SET release_count=1 WHERE publication_id='${uid(3)}';`,true).status,0);
    assert.notEqual(sql(name,`DELETE FROM catalog_review_issue_resolution WHERE publication_id='${uid(3)}';`,true).status,0);
    const mismatchedResolution=sql(name,`INSERT INTO catalog_review_issue_resolution(publication_id,candidate_id,candidate_revision,draft_revision,blocker_code,resolution_code,resolved_at,resolved_by) VALUES('${uid(3)}','${uid(2)}',2,1,'MISMATCH','ADMIN_ACCEPTED_PARTIAL_PUBLICATION',now(),'${uid(9)}');`,true);
    assert.notEqual(mismatchedResolution.status,0); assert.match(`${mismatchedResolution.stdout}\n${mismatchedResolution.stderr}`,/CATALOG_REVIEW_ISSUE_RESOLUTION_MISMATCH/);
    const blocked=sql(name,readFileSync(files[7],"utf8"),true); assert.notEqual(blocked.status,0); assert.match(`${blocked.stdout}\n${blocked.stderr}`,/CATALOG_REVIEW_PUBLICATION_NOT_EMPTY/);
    sql(name,"TRUNCATE catalog_review_publication_candidate,catalog_review_publication_release,catalog_review_issue_resolution,catalog_review_publication;");
    sql(name,readFileSync(files[11],"utf8"));
    sql(name,readFileSync(files[7],"utf8"));
    assert.equal(sql(name,"SELECT to_regclass('public.catalog_review_publication') IS NULL;").stdout.trim(),"t");
  }finally{docker(["rm","--force","--volumes",name],undefined,true);}
});

test("Postgres repository atomically publishes and hydrates one v2 TOU review batch", async()=>{
  assert.ok(existsSync(generationMigration), `missing migration: ${fileURLToPath(generationMigration)}`);
  const name=`yhcpower-review-publication-repo-${randomUUID()}`;
  const password=randomBytes(18).toString("hex");
  try{
    docker(["run","--detach","--name",name,"--tmpfs","/var/lib/postgresql/data","-p","127.0.0.1::5432","-e",`POSTGRES_PASSWORD=${password}`,"-e","POSTGRES_DB=catalog_test","postgres:17-alpine"]);
    await ready(name);
    for(const file of files.slice(0,7))sql(name,readFileSync(file,"utf8"));
    sql(name,readFileSync(files[8],"utf8"));
    sql(name,readFileSync(files[10],"utf8"));
    sql(name,"CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;");
    sql(name,readFileSync(generationMigration,"utf8"));
    sql(name,"ALTER TABLE public.catalog_ui_generation OWNER TO yhcpower_app;");
    sql(name,`
      INSERT INTO catalog_import_batch(batch_id,source_manifest_sha256,importer_version,request_digest,status,summary_json,created_at,created_by,applied_at,applied_by)
      VALUES('${uid(1)}','${"a".repeat(64)}','repo-test-v1','${"b".repeat(64)}','APPLIED','{}',now(),'${uid(9)}',now(),'${uid(9)}');
      INSERT INTO catalog_import_candidate(candidate_id,batch_id,target_catalog_type,target_category_code,source_asset_id,source_locator,source_version,source_sha256,source_record_key,province_code,classification,raw_payload,blocker_codes,issues_json,created_at,created_by)
      VALUES('${uid(2)}','${uid(1)}','tou-plans','TOU_PLAN','source','synthetic://source','v1','${"c".repeat(64)}','TOU:44:ALL','44','PENDING_REVIEW','{}','[]','[]',now(),'${uid(9)}');
      INSERT INTO catalog_import_candidate(candidate_id,batch_id,target_catalog_type,target_category_code,source_asset_id,source_locator,source_version,source_sha256,source_record_key,province_code,classification,raw_payload,blocker_codes,issues_json,created_at,created_by)
      VALUES
      ('${uid(3)}','${uid(1)}','proxy-tariffs','PROXY_TARIFF','source','synthetic://tariff','v1','${"e".repeat(64)}','TARIFF:44:PARTIAL','44','PENDING_REVIEW','{}','["TARGET_CONTRACT_DIMENSIONS_INCOMPLETE"]','[]',now(),'${uid(9)}'),
      ('${uid(4)}','${uid(1)}','proxy-tariffs','PROXY_TARIFF','source','synthetic://rollback','v1','${"f".repeat(64)}','TARIFF:44:ROLLBACK','44','PENDING_REVIEW','{}','[]','[]',now(),'${uid(9)}');
      INSERT INTO catalog_import_candidate(candidate_id,batch_id,target_catalog_type,target_category_code,source_asset_id,source_locator,source_version,source_sha256,source_record_key,province_code,classification,raw_payload,mapped_payload,blocker_codes,issues_json,created_at,created_by)
      VALUES
      ('${uid(5)}','${uid(1)}','geo-grid','ADMIN_REGION','source','synthetic://country','v1','${"1".repeat(64)}','CN',NULL,'VERIFIED_PUBLISHABLE','{"regionCode":"CN","level":"COUNTRY","parentRegionCode":null}','{"regionCode":"CN","displayName":"中国","level":"COUNTRY","parentRegionReleaseId":null,"active":true}','[]','[]',now(),'${uid(9)}'),
      ('${uid(6)}','${uid(1)}','geo-grid','ADMIN_REGION','source','synthetic://province','v1','${"2".repeat(64)}','CN_P_44','44','VERIFIED_PUBLISHABLE','{"regionCode":"CN_P_44","level":"PROVINCE","parentRegionCode":"CN"}','{"regionCode":"CN_P_44","displayName":"广东省","level":"PROVINCE","parentRegionReleaseId":null,"active":true}','[]','[]',now(),'${uid(9)}'),
      ('${uid(7)}','${uid(1)}','geo-grid','ADMIN_REGION','source','synthetic://city','v1','${"3".repeat(64)}','CN_C_4401','44','VERIFIED_PUBLISHABLE','{"regionCode":"CN_C_4401","level":"CITY","parentRegionCode":"CN_P_44"}','{"regionCode":"CN_C_4401","displayName":"广州市","level":"CITY","parentRegionReleaseId":null,"active":true}','[]','[]',now(),'${uid(9)}');
      INSERT INTO catalog_import_review_draft(candidate_id,base_candidate_revision,draft_payload,revision,created_at,created_by,updated_at,updated_by)
      VALUES('${uid(2)}',1,'{}',1,now(),'${uid(9)}',now(),'${uid(9)}');
      INSERT INTO catalog_import_review_draft(candidate_id,base_candidate_revision,draft_payload,revision,created_at,created_by,updated_at,updated_by)
      VALUES
      ('${uid(3)}',1,'{}',1,now(),'${uid(9)}',now(),'${uid(9)}'),
      ('${uid(4)}',1,'{}',1,now(),'${uid(9)}',now(),'${uid(9)}'),
      ('${uid(7)}',1,'{"catalogType":"geo-grid","regionCode":"CN_C_4401","displayName":"","level":"CITY","parentRegionCode":"CN_P_44","active":true}',1,now(),'${uid(9)}',now(),'${uid(9)}');
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES('${uid(90)}','ADMIN_REGION','GLOBAL',now(),'${uid(9)}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES('${uid(91)}','${uid(90)}',1,'DRAFT',now(),now(),'${uid(9)}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES('${uid(92)}','${uid(91)}','OFFICIAL','synthetic://country');
      INSERT INTO admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active) VALUES('${uid(91)}','CN','中国','COUNTRY',NULL,true);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${uid(9)}' WHERE release_id='${uid(91)}';
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES('${uid(100)}','ADMIN_REGION','GLOBAL',now(),'${uid(9)}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES('${uid(101)}','${uid(100)}',1,'DRAFT',now(),now(),'${uid(9)}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES('${uid(102)}','${uid(101)}','OFFICIAL','synthetic://region');
      INSERT INTO admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active) VALUES('${uid(101)}','CN_P_44','广东省','PROVINCE','${uid(91)}',true);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${uid(9)}' WHERE release_id='${uid(101)}';
    `);
    const portOutput=docker(["port",name,"5432/tcp"]).stdout.trim();
    const port=portOutput.match(/:(\d+)$/)?.[1]; assert.ok(port,portOutput);
    const script=`
import asyncio, json, os
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_import.repository import PostgresCatalogImportRepository
from yhcpower_platform.catalog_import.publication import ReviewPublicationService
from yhcpower_platform.catalog_import.models import PublishReviewCandidateRequest
uid=lambda n:f"00000000-0000-4000-8000-{n:012d}"
async def main():
 repo=PostgresCatalogRepository(os.environ["DATABASE_URL"])
 publication={"publicationId":uid(30),"candidateId":uid(2),"candidateRevision":1,"draftRevision":1,"sourceSha256":"c"*64,"targetCatalogType":"tou-plans","validationSha256":"d"*64,"publishedAt":"2026-09-23T00:00:00Z","publishedBy":uid(9)}
 record={"release":{"contractVersion":"1.0.0","categoryCode":"TOU_PLAN","objectId":uid(20),"releaseId":uid(21),"version":1,"scopeType":"GLOBAL","ownerOemId":None,"status":"PUBLISHED","validFrom":"2026-01-01T00:00:00Z","validTo":None,"sourceRefs":[{"sourceId":uid(2),"sourceTypeCode":"REVIEW_CANDIDATE","locator":"review://candidate/test","version":"v1","sha256":"c"*64}],"createdAt":"2026-09-23T00:00:00Z","createdBy":uid(9),"publishedAt":"2026-09-23T00:00:00Z","publishedBy":uid(9),"schemaVersion":"2.0.0"},"data":{"regionReleaseId":uid(101),"gridAreaReleaseId":None,"displayName":"Guangdong TOU","applicableCities":[],"applicableUserCategories":[],"applicableUserTypes":[],"periods":[]}}
 stale_code=None
 try: await repo.publish_review_batch({**publication,"publicationId":uid(31),"candidateRevision":2},[record])
 except Exception as error: stale_code=getattr(error,"code",None)
 count_after_stale=await (await repo._connection()).fetchval("SELECT count(*) FROM catalog_release WHERE release_id=$1::uuid",uid(21))
 first=await repo.publish_review_batch(publication,[record]); second=await repo.publish_review_batch(publication,[record]); items=await repo.list("tou-plans")
 def tariff_record(release_id,object_id,rates,city=None,billing=None):
  return {"release":{**record["release"],"categoryCode":"PROXY_TARIFF","objectId":object_id,"releaseId":release_id,"sourceRefs":[{**record["release"]["sourceRefs"][0],"sourceId":uid(3),"locator":"review://candidate/tariff","sha256":"e"*64}]},"data":{"regionReleaseId":uid(101),"gridAreaReleaseId":None,"city":city,"gridZone":None,"userCategory":None,"userType":None,"voltageLevel":None,"billingMode":None,"capacityBand":None,"billingPeriod":billing,"touPlanReleaseId":None,"currency":"CNY","energyUnit":"CNY/kWh","taxIncluded":True,"rates":rates,"capacityPriceCnyPerKvaMonth":None,"demandPriceCnyPerKwMonth":None,"components":[],"priceComponent":None,"dataStatus":None,"sourceLevel":None,"sourceName":None,"sourceUrl":None,"publishDate":None,"collectDate":None}}
 tariff_publication={"publicationId":uid(40),"candidateId":uid(3),"candidateRevision":1,"draftRevision":1,"sourceSha256":"e"*64,"targetCatalogType":"proxy-tariffs","validationSha256":"a"*64,"publishedAt":"2026-09-23T00:00:00Z","publishedBy":uid(9),"resolvedBlockerCodes":["TARGET_CONTRACT_DIMENSIONS_INCOMPLETE"]}
 partial=tariff_record(uid(41),uid(141),[])
 complete=tariff_record(uid(42),uid(142),[{"tierCode":"FLAT","energyPrice":0.6}],"Guangzhou","2026-01")
 tariff_first=await repo.publish_review_batch(tariff_publication,[partial,complete]); tariff_second=await repo.publish_review_batch(tariff_publication,[partial,complete]); tariffs=await repo.list("proxy-tariffs")
 rollback_publication={**tariff_publication,"publicationId":uid(50),"candidateId":uid(4),"sourceSha256":"f"*64,"resolvedBlockerCodes":[]}
 rollback_code=None
 try: await repo.publish_review_batch(rollback_publication,[tariff_record(uid(51),uid(151),[]),complete])
 except Exception as error: rollback_code=getattr(error,"code",None)
 rollback_release_count=await (await repo._connection()).fetchval("SELECT count(*) FROM catalog_release WHERE release_id=$1::uuid",uid(51))
 rollback_publication_count=await (await repo._connection()).fetchval("SELECT count(*) FROM catalog_review_publication WHERE publication_id=$1::uuid",uid(50))
 resolution_count=await (await repo._connection()).fetchval("SELECT count(*) FROM catalog_review_issue_resolution WHERE publication_id=$1::uuid",uid(40))
 def geo_record(candidate_id,release_id,object_id,code,name,level,parent_release_id,sha):
  return {"release":{**record["release"],"categoryCode":"ADMIN_REGION","objectId":object_id,"releaseId":release_id,"schemaVersion":"1.0.0","sourceRefs":[{"sourceId":candidate_id,"sourceTypeCode":"REVIEW_CANDIDATE","locator":f"review://candidate/{candidate_id}","version":"v1","sha256":sha}]} ,"data":{"regionCode":code,"displayName":name,"level":level,"parentRegionReleaseId":parent_release_id,"active":True}}
 geo_records=[geo_record(uid(5),uid(61),uid(161),"CN","中国","COUNTRY",None,"1"*64),geo_record(uid(6),uid(62),uid(162),"CN_P_44","广东省","PROVINCE",uid(61),"2"*64),geo_record(uid(7),uid(63),uid(163),"CN_C_4401","","CITY",uid(62),"3"*64)]
 service=ReviewPublicationService(PostgresCatalogImportRepository(os.environ["DATABASE_URL"]),repo)
 service_preview=await service.preview(uid(5),uid(9))
 service_result=await service.publish(uid(5),PublishReviewCandidateRequest(candidateRevision=1,draftRevision=None,validationSha256=service_preview["validationSha256"]),uid(9))
 geo_publication={"publicationId":uid(60),"candidateId":uid(5),"candidateRevision":1,"draftRevision":None,"sourceSha256":"1"*64,"targetCatalogType":"geo-grid","validationSha256":"6"*64,"publishedAt":"2026-09-24T00:00:00Z","publishedBy":uid(9),"resolvedBlockerCodes":["SHARED_SOURCE_LIMITATION"],"resolvedBlockers":[{"candidateId":uid(6),"candidateRevision":1,"draftRevision":None,"blockerCode":"SHARED_SOURCE_LIMITATION"},{"candidateId":uid(7),"candidateRevision":1,"draftRevision":1,"blockerCode":"SHARED_SOURCE_LIMITATION"}],"publicationScope":"ADMIN_REGION_SUBTREE","scopeRootRegionCode":"CN","candidateCount":3,"draftCount":1,"descendantDraftCount":1,"activeAdminRegionCandidateCount":3,"candidateSnapshots":[{"candidateId":uid(5),"candidateRevision":1,"draftRevision":None,"sourceSha256":"1"*64,"releaseId":uid(61),"usedDraft":False},{"candidateId":uid(6),"candidateRevision":1,"draftRevision":None,"sourceSha256":"2"*64,"releaseId":uid(62),"usedDraft":False},{"candidateId":uid(7),"candidateRevision":1,"draftRevision":1,"sourceSha256":"3"*64,"releaseId":uid(63),"usedDraft":True}]}
 phantom_code=None
 try: await repo.publish_review_batch({**geo_publication,"publicationId":uid(64),"activeAdminRegionCandidateCount":4},geo_records)
 except Exception as error: phantom_code=getattr(error,"code",None)
 phantom_release_count=await (await repo._connection()).fetchval("SELECT count(*) FROM catalog_release WHERE release_id=ANY($1::uuid[])",[uid(61),uid(62),uid(63)])
 geo_result=await repo.publish_review_batch(geo_publication,geo_records)
 geo_second=await repo.publish_review_batch(geo_publication,geo_records)
 generations=await (await repo._connection()).fetch("SELECT catalog_type,generation FROM catalog_ui_generation ORDER BY catalog_type")
 hierarchy_memberships=await (await repo._connection()).fetchval("SELECT count(*) FROM catalog_review_publication_candidate WHERE publication_id=$1::uuid",uid(60))
 hierarchy_resolutions=await (await repo._connection()).fetchval("SELECT count(*) FROM catalog_review_issue_resolution WHERE publication_id=$1::uuid",uid(60))
 print(json.dumps({"staleCode":stale_code,"countAfterStale":count_after_stale,"first":first,"second":second,"schemaVersion":items[0]["release"]["schemaVersion"],"userTypes":items[0]["data"]["applicableUserTypes"],"tariffFirst":tariff_first,"tariffSecond":tariff_second,"tariffs":[item["data"] for item in tariffs],"rollbackCode":rollback_code,"rollbackReleaseCount":rollback_release_count,"rollbackPublicationCount":rollback_publication_count,"resolutionCount":resolution_count,"servicePreviewCount":service_preview["candidateCount"],"serviceResult":service_result,"phantomCode":phantom_code,"phantomReleaseCount":phantom_release_count,"geoResult":geo_result,"geoSecond":geo_second,"hierarchyMemberships":hierarchy_memberships,"hierarchyResolutions":hierarchy_resolutions,"generations":{row["catalog_type"]:row["generation"] for row in generations}},ensure_ascii=False))
asyncio.run(main())`;
    const probe=spawnSync("python",["-c",script],{cwd:root,encoding:"utf8",shell:false,env:{...process.env,PYTHONPATH:fileURLToPath(new URL("../../services/platform-api/src",import.meta.url)),DATABASE_URL:`postgresql://postgres:${password}@127.0.0.1:${port}/catalog_test`}});
    assert.equal(probe.status,0,`${probe.stdout}\n${probe.stderr}`);
    const result=JSON.parse(probe.stdout.trim());
    assert.equal(result.staleCode,"VERSION_CONFLICT"); assert.equal(result.countAfterStale,0);
    assert.equal(result.first.idempotent,false); assert.equal(result.second.idempotent,true); assert.equal(result.second.publishedAt,result.first.publishedAt);
    assert.equal(result.schemaVersion,"2.0.0"); assert.deepEqual(result.userTypes,[]);
    assert.equal(result.tariffFirst.releaseCount,2); assert.equal(result.tariffSecond.idempotent,true); assert.deepEqual(result.tariffSecond.resolvedBlockerCodes,["TARGET_CONTRACT_DIMENSIONS_INCOMPLETE"]);
    assert.equal(result.tariffs.length,2); assert.equal(result.tariffs[0].city,null); assert.deepEqual(result.tariffs[0].rates,[]); assert.equal(result.tariffs[0].taxIncluded,true); assert.equal(result.tariffs[1].city,"Guangzhou"); assert.deepEqual(result.tariffs[1].rates,[{tierCode:"FLAT",energyPrice:0.6}]);
    assert.equal(result.resolutionCount,1); assert.equal(result.rollbackCode,"VERSION_CONFLICT"); assert.equal(result.rollbackReleaseCount,0); assert.equal(result.rollbackPublicationCount,0);
    assert.equal(result.phantomCode,"VERSION_CONFLICT"); assert.equal(result.phantomReleaseCount,0);
    assert.equal(result.servicePreviewCount,3); assert.equal(result.serviceResult.releaseCount,3);
    assert.equal(result.geoResult.releaseCount,3); assert.equal(result.geoSecond.idempotent,true); assert.deepEqual(result.geoSecond.resolvedBlockerCodes,["SHARED_SOURCE_LIMITATION"]); assert.equal(result.hierarchyMemberships,3); assert.equal(result.hierarchyResolutions,2);
    assert.deepEqual(result.generations,{"geo-grid":3,"proxy-tariffs":4,"tou-plans":4});
    assert.equal(sql(name,"SELECT count(*) FROM catalog_review_publication; SELECT count(*) FROM catalog_review_publication_release; SELECT count(*) FROM catalog_review_issue_resolution;").stdout.trim(),"4\n9\n3");
  }finally{docker(["rm","--force","--volumes",name],undefined,true);}
});
