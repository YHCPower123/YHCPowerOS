import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const migrations = fileURLToPath(new URL("../../database/postgres/migrations/", import.meta.url));
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = uid(999);

function docker(args, input, allowFailure = false) {
  const result = spawnSync("docker", args, { encoding: "utf8", input, shell: false });
  if (!allowFailure && result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`);
  return result;
}

function sql(container, statement, allowFailure = false) {
  return docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test",
    "-v", "ON_ERROR_STOP=1", "-qAt"], statement, allowFailure);
}

function migration(container, number) {
  const name = readdirSync(migrations).find((item) => item.startsWith(String(number).padStart(6, "0") + "_") && item.endsWith(".up.sql"));
  assert.ok(name, `migration ${number} is missing`);
  sql(container, readFileSync(new URL(name, `file:///${migrations.replaceAll("\\", "/")}/`), "utf8"));
  if (number === 10) sql(container, "ALTER TABLE public.catalog_ui_generation OWNER TO yhcpower_app;");
}

test("a published price area and its GEO binding are deleted together after a fingerprinted preview", async () => {
  const container = `yhcpower-geo-base-delete-${randomUUID()}`;
  try {
    const password = randomBytes(18).toString("hex");
    docker(["run", "--detach", "--name", container, "--tmpfs", "/var/lib/postgresql/data",
      "--publish", "127.0.0.1::5432", "-e", `POSTGRES_PASSWORD=${password}`,
      "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (sql(container, "SELECT 1", true).status === 0) { ready = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.ok(ready);
    sql(container, "CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;");
    for (let number = 1; number <= 16; number += 1) migration(container, number);
    sql(container, `DO $$ DECLARE item record; BEGIN
      FOR item IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
        EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',item.tablename);
      END LOOP; END $$;`);
    for (let number = 17; number <= 35; number += 1) migration(container, number);
    migration(container, 36);

    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
        ('${uid(1)}','ADMIN_REGION','GLOBAL',now(),'${actor}'),
        ('${uid(2)}','PRICE_AREA','GLOBAL',now(),'${actor}'),
        ('${uid(3)}','REGION_PRICE_AREA_BINDING','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES
        ('${uid(101)}','${uid(1)}',1,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','1.0.0'),
        ('${uid(102)}','${uid(2)}',1,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','1.0.0'),
        ('${uid(103)}','${uid(3)}',1,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','2.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES
        ('${uid(201)}','${uid(101)}','TEST_SOURCE','synthetic://region'),
        ('${uid(202)}','${uid(102)}','TEST_SOURCE','synthetic://area'),
        ('${uid(203)}','${uid(103)}','TEST_SOURCE','synthetic://binding');
      INSERT INTO admin_region(release_id,region_code,display_name,region_level,active)
        VALUES ('${uid(101)}','CN','中国','COUNTRY',true);
      INSERT INTO price_area(release_id,price_area_code,display_name)
        VALUES ('${uid(102)}','TEST_AREA','测试价区');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id IN ('${uid(101)}','${uid(102)}');
      INSERT INTO region_price_area_binding_v2(release_id,region_object_id,price_area_object_id,coverage_type,is_default)
        VALUES ('${uid(103)}','${uid(1)}','${uid(2)}','COMBINATION',false);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(103)}';
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(114)}','${uid(3)}',2,'DRAFT','2026-02-01 00:00+00',now(),'${actor}','2.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES ('${uid(214)}','${uid(114)}','TEST_SOURCE','synthetic://binding-revision');
      INSERT INTO region_price_area_binding_v2(release_id,region_object_id,price_area_object_id,coverage_type,is_default)
        VALUES ('${uid(114)}','${uid(1)}','${uid(2)}','COMBINATION',false);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(114)}';
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(115)}','${uid(3)}',3,'DRAFT','2026-03-01 00:00+00',now(),'${actor}','2.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES ('${uid(215)}','${uid(115)}','TEST_SOURCE','synthetic://binding-draft');
      INSERT INTO region_price_area_binding_v2(release_id,region_object_id,price_area_object_id,coverage_type,is_default)
        VALUES ('${uid(115)}','${uid(1)}','${uid(2)}','COMBINATION',false);
    `);
    const preview = JSON.parse(sql(container, `SELECT catalog_geo_base_delete_preview('${uid(102)}')`).stdout.trim());
    assert.equal(preview.categoryCode, "PRICE_AREA");
    assert.equal(sql(container, `SELECT has_table_privilege('yhcpower_catalog_delete_owner',
      'public.catalog_price_area_country', 'SELECT')`).stdout.trim(), "f");
    assert.deepEqual(preview.dependentReleaseIds, [uid(103), uid(114), uid(115)]);
    assert.equal(preview.blocked, false);
    sql(container, `UPDATE catalog_release_source SET locator='synthetic://binding-draft-edited'
      WHERE release_id='${uid(115)}'`);
    const afterDraftBindingEdit = JSON.parse(sql(container,
      `SELECT catalog_geo_base_delete_preview('${uid(102)}')`).stdout.trim());
    assert.notEqual(afterDraftBindingEdit.fingerprint, preview.fingerprint);
    sql(container, `INSERT INTO tou_v4_boundary
      (boundary_id,target_release_id,target_price_area_object_id,scope_type,user_category,user_type,billing_mode,voltage_level,valid_from,boundary_reason,event_order,created_by)
      VALUES ('${uid(301)}','${uid(101)}','${uid(2)}','GLOBAL','工商业用电','常规代理购电','单一制','1-10千伏','2026-01-01 00:00+08','STOPPED',1,'${actor}');`);
    const logicallyBlocked = JSON.parse(sql(container, `SELECT catalog_geo_base_delete_preview('${uid(102)}')`).stdout.trim());
    assert.equal(logicallyBlocked.blocked, false);
    assert.equal(logicallyBlocked.logicalReferences.touV4Boundary.length, 1);
    assert.notEqual(logicallyBlocked.fingerprint, preview.fingerprint);
    sql(container, `DELETE FROM tou_v4_boundary WHERE boundary_id='${uid(301)}'`);
    const stale = sql(container, `SELECT catalog_delete_geo_base_exact('${uid(102)}','stale','${actor}')`, true);
    assert.notEqual(stale.status, 0);
    assert.match(stale.stderr, /CATALOG_DELETE_SELECTION_CHANGED/);
    const deleted = JSON.parse(sql(container,
      `SELECT catalog_delete_geo_base_exact('${uid(102)}','${afterDraftBindingEdit.fingerprint}','${actor}')`).stdout.trim());
    assert.equal(deleted.status, "DELETED");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id IN ('${uid(102)}','${uid(103)}','${uid(114)}','${uid(115)}')`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_object WHERE object_id IN ('${uid(2)}','${uid(3)}')`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_current_absence WHERE deleted_release_id IN ('${uid(102)}','${uid(103)}')`).stdout.trim(), "2");

    sql(container, `INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(104)}','${uid(1)}',2,'DRAFT','2026-02-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES ('${uid(204)}','${uid(104)}','TEST_SOURCE','synthetic://region-revision');
      INSERT INTO admin_region(release_id,region_code,display_name,region_level,active)
        VALUES ('${uid(104)}','CN','中国','COUNTRY',true);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(104)}';`);
    const regionPreview = JSON.parse(sql(container, `SELECT catalog_geo_base_delete_preview('${uid(104)}')`).stdout.trim());
    assert.equal(regionPreview.categoryCode, "ADMIN_REGION");
    assert.equal(regionPreview.blocked, true);
    assert.equal(regionPreview.otherObjectReleases.length, 1);
    assert.ok(regionPreview.blockers.some((item) => item.table === "otherObjectReleases" && item.count === 1));
    const historicalBlock = sql(container,
      `SELECT catalog_delete_geo_base_exact('${uid(104)}','${regionPreview.fingerprint}','${actor}')`, true);
    assert.notEqual(historicalBlock.status, 0);
    assert.match(historicalBlock.stderr, /CATALOG_DELETE_DEPENDENCIES_REQUIRE_ATOMIC_COMPOSITION/);
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id IN ('${uid(101)}','${uid(104)}')`).stdout.trim(), "2");

    sql(container, `INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${uid(4)}','ADMIN_REGION','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(105)}','${uid(4)}',1,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES ('${uid(205)}','${uid(105)}','TEST_SOURCE','synthetic://leaf-country');
      INSERT INTO admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active)
        VALUES ('${uid(105)}','CN_P_TEST','测试省份','PROVINCE','${uid(101)}',true);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(105)}';`);
    const leafPreview = JSON.parse(sql(container, `SELECT catalog_geo_base_delete_preview('${uid(105)}')`).stdout.trim());
    assert.equal(leafPreview.blocked, false);
    const regionDeleted = JSON.parse(sql(container,
      `SELECT catalog_delete_geo_base_exact('${uid(105)}','${leafPreview.fingerprint}','${actor}')`).stdout.trim());
    assert.equal(regionDeleted.status, "DELETED");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id='${uid(101)}'`).stdout.trim(), "1");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id='${uid(105)}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_object WHERE object_id='${uid(1)}'`).stdout.trim(), "1");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_object WHERE object_id='${uid(4)}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT business_key->>'regionCode' FROM catalog_current_absence WHERE deleted_release_id='${uid(105)}'`).stdout.trim(), "CN_P_TEST");

    // A shared TOU source is deletable after the preview names the target.
    // The target price area survives, but it must not keep an invisible source mapping.
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
        ('${uid(5)}','PRICE_AREA','GLOBAL',now(),'${actor}'),
        ('${uid(6)}','PRICE_AREA','GLOBAL',now(),'${actor}'),
        ('${uid(7)}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES
        ('${uid(106)}','${uid(5)}',1,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','1.0.0'),
        ('${uid(107)}','${uid(6)}',1,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','1.0.0'),
        ('${uid(108)}','${uid(7)}',1,'DRAFT','2025-12-31 16:00+00',now(),'${actor}','3.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES
        ('${uid(206)}','${uid(106)}','TEST_SOURCE','synthetic://shared-source'),
        ('${uid(207)}','${uid(107)}','TEST_SOURCE','synthetic://shared-target'),
        ('${uid(208)}','${uid(108)}','APPROVED_BASE_TABLE','synthetic://shared-tou');
      INSERT INTO price_area(release_id,price_area_code,display_name) VALUES
        ('${uid(106)}','SHARED_SOURCE','分时时段来源'),
        ('${uid(107)}','SHARED_TARGET','借用分时时段');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id IN ('${uid(106)}','${uid(107)}');
      INSERT INTO catalog_price_area_country(price_area_object_id,country_code) VALUES
        ('${uid(5)}','CN'),('${uid(6)}','CN');
      INSERT INTO tou_price_area_source(target_price_area_object_id,source_price_area_object_id)
        VALUES ('${uid(6)}','${uid(5)}');
      INSERT INTO tou_plan_v3(release_id,price_area_object_id,price_area_release_id,display_name,
        applicable_cities,applicable_user_categories,applicable_user_types) VALUES
        ('${uid(108)}','${uid(5)}','${uid(106)}','测试时段',ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO tou_period_v3(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
        VALUES ('${uid(108)}',1,'ALL_DAYS',0,1440,'FLAT',1);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(108)}';
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${uid(9)}','PROXY_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(109)}','${uid(9)}',1,'DRAFT','2025-12-31 16:00+00',now(),'${actor}','3.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES ('${uid(209)}','${uid(109)}','TEST_SOURCE','synthetic://shared-proxy');
      INSERT INTO proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,
        user_category,user_type,billing_mode,voltage_level,billing_period,
        currency,energy_unit,tax_included)
        VALUES ('${uid(109)}','${uid(5)}','${uid(106)}',
          '工商业用电','常规代理购电','单一制','1-10千伏','2026-01','CNY','CNY/kWh',true);
      INSERT INTO proxy_tariff_v22_detail(release_id,source_price_area_name,province_code,
        agency_price_cny_kwh,workbook_sha256,sheet_row,source_locator)
        VALUES ('${uid(109)}','分时时段来源','CN_P_44',0.3,repeat('f',64),2,'synthetic://shared-proxy');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(109)}';
      INSERT INTO catalog_import_batch(batch_id,source_manifest_sha256,importer_version,
        request_digest,status,summary_json,created_at,created_by,applied_at,applied_by)
        VALUES ('${uid(216)}',repeat('a',64),'geo-delete-test',repeat('b',64),
          'APPLIED','{}'::jsonb,now(),'${actor}',now(),'${actor}');
      INSERT INTO catalog_import_candidate(candidate_id,batch_id,target_catalog_type,
        target_category_code,source_asset_id,source_locator,source_version,source_sha256,
        source_record_key,classification,raw_payload,blocker_codes,issues_json,created_at,created_by)
        VALUES ('${uid(217)}','${uid(216)}','proxy-tariffs','PROXY_TARIFF',
          'synthetic-review','synthetic://shared-proxy-review','1',repeat('c',64),
          'proxy-review','VERIFIED_PUBLISHABLE','{}'::jsonb,'[]'::jsonb,'[]'::jsonb,
          now(),'${actor}');
      INSERT INTO catalog_review_publication(publication_id,candidate_id,candidate_revision,
        source_sha256,target_catalog_type,status,release_count,validation_sha256,published_at,published_by)
        VALUES ('${uid(218)}','${uid(217)}',1,repeat('c',64),'proxy-tariffs',
          'PUBLISHED',1,repeat('d',64),now(),'${actor}');
      INSERT INTO catalog_review_publication_release(publication_id,release_id,release_order)
        VALUES ('${uid(218)}','${uid(109)}',1);
      INSERT INTO catalog_review_publication_candidate(publication_id,candidate_id,
        candidate_revision,source_sha256,release_id,publication_order,used_draft)
        VALUES ('${uid(218)}','${uid(217)}',1,repeat('c',64),'${uid(109)}',1,false);
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${uid(23)}','REGION_PRICE_AREA_BINDING','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(128)}','${uid(23)}',1,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','2.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES ('${uid(228)}','${uid(128)}','TEST_SOURCE','synthetic://reviewed-binding');
      INSERT INTO region_price_area_binding_v2(release_id,region_object_id,price_area_object_id,coverage_type,is_default)
        VALUES ('${uid(128)}','${uid(1)}','${uid(5)}','COMBINATION',false);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(128)}';
      INSERT INTO catalog_review_publication_release(publication_id,release_id,release_order)
        VALUES ('${uid(218)}','${uid(128)}',2);
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(112)}','${uid(5)}',2,'DRAFT','2026-02-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES ('${uid(212)}','${uid(112)}','TEST_SOURCE','synthetic://shared-source-revision');
      INSERT INTO price_area(release_id,price_area_code,display_name)
        VALUES ('${uid(112)}','SHARED_SOURCE','分时时段来源修订');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(112)}';
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${uid(12)}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(113)}','${uid(12)}',1,'DRAFT','2026-03-01 00:00:00+08',now(),'${actor}','4.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES ('${uid(213)}','${uid(113)}','TEST_SOURCE','synthetic://shared-exception');
      INSERT INTO tou_plan_v4(release_id,price_area_object_id,price_area_release_id,display_name,
        user_category,user_type,billing_mode,voltage_level)
        VALUES ('${uid(113)}','${uid(5)}','${uid(112)}','分类时段例外',
          '工商业用电','常规代理购电','单一制','1-10千伏');
      INSERT INTO tou_period_v4(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
        VALUES ('${uid(113)}',3,'ALL_DAYS',0,1440,'PEAK',1);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(113)}';
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${uid(14)}','PROXY_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(117)}','${uid(14)}',1,'DRAFT','2026-01-31 16:00+00',now(),'${actor}','3.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES ('${uid(219)}','${uid(117)}','TEST_SOURCE','synthetic://proxy-child');
      INSERT INTO proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,
        user_category,user_type,billing_mode,voltage_level,billing_period,
        currency,energy_unit,tax_included)
        VALUES ('${uid(117)}','${uid(5)}','${uid(112)}',
          '工商业用电','常规代理购电','单一制','1-10千伏','2026-02','CNY','CNY/kWh',true);
      INSERT INTO proxy_tariff_v22_detail(release_id,source_price_area_name,province_code,
        agency_price_cny_kwh,workbook_sha256,sheet_row,source_locator,base_release_id)
        VALUES ('${uid(117)}','分时时段来源','CN_P_44',0.32,repeat('f',64),4,
          'synthetic://proxy-child','${uid(109)}');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(117)}';
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${uid(15)}','PROXY_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(118)}','${uid(15)}',1,'DRAFT','2026-04-30 16:00+00',now(),'${actor}','3.0.0');
      INSERT INTO proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,
        user_category,user_type,billing_mode,voltage_level,billing_period,
        currency,energy_unit,tax_included)
        VALUES ('${uid(118)}','${uid(5)}','${uid(112)}',
          '工商业用电','常规代理购电','单一制','1-10千伏','2026-05','CNY','CNY/kWh',true);
      INSERT INTO proxy_tariff_v22_detail(release_id,source_price_area_name,province_code,
        agency_price_cny_kwh,workbook_sha256,sheet_row,source_locator,base_release_id)
        VALUES ('${uid(118)}','分时时段来源','CN_P_44',0.33,repeat('f',64),5,
          'synthetic://proxy-draft','${uid(109)}');
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${uid(16)}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(119)}','${uid(16)}',1,'DRAFT','2026-05-01 00:00:00+08',now(),'${actor}','3.0.0');
      INSERT INTO tou_plan_v3(release_id,price_area_object_id,price_area_release_id,display_name,
        applicable_cities,applicable_user_categories,applicable_user_types) VALUES
        ('${uid(119)}','${uid(5)}','${uid(112)}','测试未发布时段',ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO tou_period_v3(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
        VALUES ('${uid(119)}',5,'ALL_DAYS',0,1440,'FLAT',1);
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${uid(17)}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(120)}','${uid(17)}',1,'DRAFT','2026-06-01 00:00:00+08',now(),'${actor}','4.0.0');
      INSERT INTO tou_plan_v4(release_id,price_area_object_id,price_area_release_id,display_name,
        user_category,user_type,billing_mode,voltage_level) VALUES
        ('${uid(120)}','${uid(5)}','${uid(112)}','测试未发布分类时段',
          '工商业用电','常规代理购电','两部制','35千伏');
      INSERT INTO tou_period_v4(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
        VALUES ('${uid(120)}',6,'ALL_DAYS',0,1440,'PEAK',1);
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(124)}','${uid(5)}',3,'DRAFT','2026-07-01 00:00:00+08',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES ('${uid(224)}','${uid(124)}','TEST_SOURCE','synthetic://draft-area-revision');
      INSERT INTO price_area(release_id,price_area_code,display_name)
        VALUES ('${uid(124)}','SHARED_SOURCE','待审价区名称');
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${uid(13)}','PROXY_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(116)}','${uid(13)}',1,'DRAFT','2025-12-31 16:00+00',now(),'${actor}','3.0.0');
      INSERT INTO proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,
        user_category,user_type,billing_mode,voltage_level,billing_period,
        currency,energy_unit,tax_included)
        VALUES ('${uid(116)}','${uid(6)}','${uid(107)}',
          '工商业用电','常规代理购电','单一制','1-10千伏','2026-01','CNY','CNY/kWh',true);
      INSERT INTO proxy_tariff_v22_detail(release_id,source_price_area_name,province_code,
        agency_price_cny_kwh,workbook_sha256,sheet_row,source_locator,base_release_id)
        VALUES ('${uid(116)}','借用分时时段','CN_P_44',0.31,repeat('f',64),3,
          'synthetic://cross-area-base','${uid(109)}');
    `);
    const crossAreaPreview = JSON.parse(sql(container,
      `SELECT catalog_geo_base_delete_preview('${uid(112)}')`).stdout.trim());
    assert.equal(crossAreaPreview.blocked, false,
      "a revision reference in another area must not block deletion of its source");
    assert.deepEqual(crossAreaPreview.crossAreaReferences.map((item) => item.dependentReleaseId),
      [uid(116)]);
    const beforeDraftAreaEdit = JSON.parse(sql(container,
      `SELECT catalog_geo_base_delete_preview('${uid(112)}')`).stdout.trim());
    sql(container, `UPDATE price_area SET display_name='待审价区名称已修改' WHERE release_id='${uid(124)}'`);
    const sharedPreview = JSON.parse(sql(container,
      `SELECT catalog_geo_base_delete_preview('${uid(112)}')`).stdout.trim());
    assert.notEqual(sharedPreview.fingerprint, beforeDraftAreaEdit.fingerprint);
    assert.equal(sharedPreview.blocked, false);
    assert.equal(sharedPreview.dependentBindings.length, 1);
    assert.equal(sharedPreview.dependentBindings[0].preview.references.reviewRelease, 1);
    assert.deepEqual(sharedPreview.areaReleaseIds, [uid(106), uid(112), uid(124)]);
    assert.deepEqual(sharedPreview.affectedTouTargetPriceAreaObjectIds, [uid(6)]);
    assert.deepEqual(sharedPreview.dependentTouReleaseIds, [uid(108)]);
    assert.deepEqual(sharedPreview.dependentTouV4ReleaseIds, [uid(113)]);
    assert.deepEqual(sharedPreview.dependentProxyReleaseIds, [uid(109), uid(117)]);
    assert.deepEqual(sharedPreview.dependentDraftProxyReleaseIds, [uid(118)]);
    assert.deepEqual(sharedPreview.dependentDraftTouReleaseIds, [uid(119)]);
    assert.deepEqual(sharedPreview.dependentDraftTouV4ReleaseIds, [uid(120)]);
    const draftUpdate = spawn("docker", ["exec", "-i", container, "psql", "-U", "postgres",
      "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"], { stdio: ["pipe", "pipe", "pipe"] });
    let draftUpdateOutput = "";
    const updateStarted = new Promise((resolve, reject) => {
      draftUpdate.stdout.on("data", (chunk) => {
        draftUpdateOutput += chunk.toString();
        if (draftUpdateOutput.includes("DRAFT_UPDATED")) resolve();
      });
      draftUpdate.on("error", reject);
    });
    const updateFinished = new Promise((resolve, reject) => {
      draftUpdate.on("close", (code) => code === 0 ? resolve() : reject(new Error(`draft update exited ${code}`)));
      draftUpdate.on("error", reject);
    });
    draftUpdate.stdin.end(`BEGIN;
      UPDATE price_area SET display_name='并发修改后的价区' WHERE release_id='${uid(124)}';
      SELECT 'DRAFT_UPDATED'; SELECT pg_sleep(2); COMMIT;`);
    await updateStarted;
    const racedDelete = sql(container,
      `SELECT catalog_delete_geo_base_exact('${uid(112)}','${sharedPreview.fingerprint}','${actor}')`, true);
    await updateFinished;
    assert.notEqual(racedDelete.status, 0);
    assert.match(racedDelete.stderr, /CATALOG_DELETE_SELECTION_CHANGED/);
    const afterConcurrentEdit = JSON.parse(sql(container,
      `SELECT catalog_geo_base_delete_preview('${uid(112)}')`).stdout.trim());
    const sharedDeleted = JSON.parse(sql(container,
      `SELECT catalog_delete_geo_base_exact('${uid(112)}','${afterConcurrentEdit.fingerprint}','${actor}')`).stdout.trim());
    assert.equal(sharedDeleted.status, "DELETED");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id IN ('${uid(106)}','${uid(108)}','${uid(109)}','${uid(112)}','${uid(113)}','${uid(117)}','${uid(118)}','${uid(119)}','${uid(120)}','${uid(124)}')`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id='${uid(128)}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_review_publication_release WHERE release_id='${uid(109)}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_review_publication_candidate WHERE release_id='${uid(109)}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_geo_base_delete_audit
      WHERE target_release_id='${uid(112)}'
        AND ARRAY['${uid(108)}','${uid(109)}','${uid(113)}','${uid(117)}','${uid(118)}','${uid(119)}','${uid(120)}']::uuid[] <@ dependent_release_ids`).stdout.trim(), "1");
    assert.equal(sql(container, `SELECT count(*) FROM tou_v4_boundary WHERE target_price_area_object_id='${uid(5)}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id='${uid(107)}'`).stdout.trim(), "1");
    assert.equal(sql(container, `SELECT source_price_area_object_id FROM tou_price_area_source
      WHERE target_price_area_object_id='${uid(6)}'`).stdout.trim(), uid(5));
    assert.equal(sql(container, `SELECT base_release_id FROM proxy_tariff_v22_detail
      WHERE release_id='${uid(116)}'`).stdout.trim(), uid(109));
    assert.equal(sql(container, `SELECT agency_price_cny_kwh FROM proxy_tariff_v22_detail
      WHERE release_id='${uid(116)}'`).stdout.trim(), "0.31");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_current_absence
      WHERE category_code='TOU_PLAN' AND business_key->>'detachedSharedSourceObjectId'='${uid(5)}'`).stdout.trim(), "0");

    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${uid(20)}','PRICE_AREA','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(125)}','${uid(20)}',1,'DRAFT','2026-01-01 00:00:00+08',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES ('${uid(225)}','${uid(125)}','TEST_SOURCE','synthetic://second-source');
      INSERT INTO price_area(release_id,price_area_code,display_name)
        VALUES ('${uid(125)}','SECOND_SOURCE','另一个时段来源');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(125)}';
      INSERT INTO catalog_price_area_country(price_area_object_id,country_code)
        VALUES ('${uid(20)}','CN');
      UPDATE tou_price_area_source SET source_price_area_object_id='${uid(20)}'
        WHERE target_price_area_object_id='${uid(6)}';
    `);
    const targetAreaPreview = JSON.parse(sql(container,
      `SELECT catalog_geo_base_delete_preview('${uid(107)}')`).stdout.trim());
    assert.equal(targetAreaPreview.blocked, false);
    assert.deepEqual(targetAreaPreview.assignedTouSourcePriceAreaObjectIds, [uid(20)]);
    const targetAreaDeleted = JSON.parse(sql(container,
      `SELECT catalog_delete_geo_base_exact('${uid(107)}','${targetAreaPreview.fingerprint}','${actor}')`).stdout.trim());
    assert.equal(targetAreaDeleted.status, "DELETED");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id='${uid(125)}'`).stdout.trim(), "1");
    assert.equal(sql(container, `SELECT count(*) FROM tou_price_area_source WHERE target_price_area_object_id='${uid(6)}'`).stdout.trim(), "0");

    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
        ('${uid(10)}','PRICE_AREA','GLOBAL',now(),'${actor}'),
        ('${uid(11)}','RETAIL_TOU_TARIFF','GLOBAL',now(),'${actor}'),
        ('${uid(21)}','TOU_PLAN','GLOBAL',now(),'${actor}'),
        ('${uid(22)}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,schema_version) VALUES
        ('${uid(110)}','${uid(10)}',1,'DRAFT','2025-06-30 17:00+00',NULL,now(),'${actor}','1.0.0'),
        ('${uid(111)}','${uid(11)}',1,'DRAFT','2025-06-30 17:00+00','2025-07-31 17:00+00',now(),'${actor}','1.0.0'),
        ('${uid(126)}','${uid(21)}',1,'DRAFT','2025-06-30 17:00+00','2026-05-31 17:00+00',now(),'${actor}','3.0.0'),
        ('${uid(127)}','${uid(22)}',1,'DRAFT','2026-05-31 17:00+00',NULL,now(),'${actor}','3.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES
        ('${uid(210)}','${uid(110)}','TEST_SOURCE','synthetic://vn-area'),
        ('${uid(211)}','${uid(111)}','OFFICIAL_PUBLICATION','synthetic://vn-retail'),
        ('${uid(226)}','${uid(126)}','OFFICIAL_PUBLICATION','synthetic://vn-old-tou'),
        ('${uid(227)}','${uid(127)}','OFFICIAL_PUBLICATION','synthetic://vn-new-tou');
      INSERT INTO price_area(release_id,price_area_code,display_name)
        VALUES ('${uid(110)}','VN_TEST','河内测试价区');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(110)}';
      INSERT INTO catalog_price_area_country(price_area_object_id,country_code)
        VALUES ('${uid(10)}','VN');
      INSERT INTO tou_plan_v3(release_id,price_area_object_id,price_area_release_id,display_name,
        applicable_cities,applicable_user_categories,applicable_user_types) VALUES
        ('${uid(126)}','${uid(10)}','${uid(110)}','越南旧时段',ARRAY['HANOI'],ARRAY[]::text[],ARRAY[]::text[]),
        ('${uid(127)}','${uid(10)}','${uid(110)}','越南新时段',ARRAY['HANOI'],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO tou_period_v3(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order) VALUES
        ('${uid(126)}',7,'ALL_DAYS',0,1440,'FLAT',1),
        ('${uid(127)}',6,'ALL_DAYS',0,1440,'FLAT',1);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id IN ('${uid(126)}','${uid(127)}');
      INSERT INTO retail_tou_tariff(release_id,country_code,price_area_object_id,price_area_release_id,
        billing_period,use_purpose,voltage_band,voltage_band_label,currency,energy_unit,tax_included)
        VALUES ('${uid(111)}','VN','${uid(10)}','${uid(110)}','2025-07','PRODUCTION','LT_6_KV',
          '不足 6 kV','VND','VND/kWh',false);
      INSERT INTO retail_tou_rate(release_id,tier_code,energy_price)
        VALUES ('${uid(111)}','FLAT',1987);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(111)}';
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${uid(19)}','RETAIL_TOU_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,schema_version)
        VALUES ('${uid(122)}','${uid(19)}',1,'DRAFT','2025-07-31 17:00+00','2025-08-31 17:00+00',now(),'${actor}','1.0.0');
      INSERT INTO retail_tou_tariff(release_id,country_code,price_area_object_id,price_area_release_id,
        billing_period,use_purpose,voltage_band,voltage_band_label,currency,energy_unit,tax_included)
        VALUES ('${uid(122)}','VN','${uid(10)}','${uid(110)}','2025-08','PRODUCTION','LT_6_KV',
          '不足 6 kV','VND','VND/kWh',false);
      INSERT INTO retail_tou_rate(release_id,tier_code,energy_price)
        VALUES ('${uid(122)}','FLAT',1999);
    `);
    const vnPreview = JSON.parse(sql(container,
      `SELECT catalog_geo_base_delete_preview('${uid(110)}')`).stdout.trim());
    assert.equal(vnPreview.blocked, false);
    assert.deepEqual(vnPreview.dependentTouReleaseIds, [uid(126), uid(127)]);
    assert.deepEqual(vnPreview.dependentRetailReleaseIds, [uid(111)]);
    assert.deepEqual(vnPreview.dependentDraftRetailReleaseIds, [uid(122)]);
    const vnDeleted = JSON.parse(sql(container,
      `SELECT catalog_delete_geo_base_exact('${uid(110)}','${vnPreview.fingerprint}','${actor}')`).stdout.trim());
    assert.equal(vnDeleted.status, "DELETED");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id IN ('${uid(110)}','${uid(111)}','${uid(122)}','${uid(126)}','${uid(127)}')`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT catalog_geo_base_delete_preview('${uid(110)}') IS NULL`).stdout.trim(), "t");
    assert.equal(sql(container, `SELECT catalog_tou_current_delete_preview('${uid(126)}') IS NULL`).stdout.trim(), "t");
    assert.equal(sql(container, `SELECT catalog_retail_tou_delete_preview('${uid(111)}') IS NULL`).stdout.trim(), "t");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_current_absence
      WHERE category_code='PRICE_AREA' AND business_key->>'priceAreaCode'='VN_TEST'`).stdout.trim(), "1");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_current_absence
      WHERE category_code='TOU_PLAN' AND business_key->>'sourcePriceAreaObjectId'='${uid(10)}'`).stdout.trim(), "2");
    // Verify current HTTP against the migrated legacy deletion state. The
    // earlier SQL cases deliberately exercise the historical exact-delete code.
    for (let number = 37; number <= 39; number += 1) migration(container, number);
    // This historical fixture contains local-time deletion gaps, whose UTC
    // timestamps alone cannot establish a business month. Candidate 40 must
    // reject rather than guess; migration 39 remains intact for exact readback.
    assert.throws(() => migration(container, 40), /GEO_GAP_MONTH_UNNORMALIZED/);
    assert.equal(sql(container, "SELECT count(*) FROM schema_migration WHERE version LIKE '000040%'").stdout.trim(), "0");
    const sharedPort = docker(["port", container, "5432/tcp"]).stdout.trim().split(":").at(-1);
    const sharedReadback = spawnSync("python", ["-c", `
from fastapi import FastAPI
from fastapi.testclient import TestClient
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService
from yhcpower_platform.catalog_runtime.routes import create_catalog_router
from yhcpower_platform.catalog_access import CatalogAccessGate
context={'trustKind':'TEST','provenanceRef':'TEST:legacy-delete-readback','subject':{'user':{'contractVersion':'1.0.0','userId':'${actor}'},'organization':None},'edition':{'defaultCountry':'CN'},'grants':[{'scope':{'scopeType':'GLOBAL','ownerOemId':None},'countryCodes':['CN','VN'],'featureCodes':['TOU_PERIOD','RETAIL_TOU_TARIFF'],'operations':['READ']}]}
import os
app = FastAPI()
app.include_router(create_catalog_router(CatalogService(PostgresCatalogRepository(os.environ["TEST_DATABASE_URL"])),access_gate=CatalogAccessGate(lambda _:context,allow_test=True)))
response = TestClient(app).get("/api/v2/catalog/tou-plans/effective", params={
    "countryCode": "CN", "priceAreaObjectId": "${uid(6)}", "simulationMonth": "2026-01"})
assert response.status_code == 200, response.text
assert response.json()["status"] == "MISSING", response.text
assert response.json()["record"] is None, response.text
print("SHARED_TARGET_MISSING_VERIFIED")
`], { encoding: "utf8", env: { ...process.env,
      PYTHONPATH: fileURLToPath(new URL("../../services/platform-api/src", import.meta.url)),
      TEST_DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${sharedPort}/catalog_test` } });
    assert.equal(sharedReadback.status, 0, `${sharedReadback.stdout}\n${sharedReadback.stderr}`);
    assert.match(sharedReadback.stdout, /SHARED_TARGET_MISSING_VERIFIED/);

    const port = docker(["port", container, "5432/tcp"]).stdout.trim().split(":").at(-1);
    const apiReadback = spawnSync("python", ["-c", `
from fastapi import FastAPI
from fastapi.testclient import TestClient
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService
from yhcpower_platform.catalog_runtime.routes import create_catalog_router
from yhcpower_platform.catalog_access import CatalogAccessGate
context={'trustKind':'TEST','provenanceRef':'TEST:legacy-delete-readback','subject':{'user':{'contractVersion':'1.0.0','userId':'${actor}'},'organization':None},'edition':{'defaultCountry':'CN'},'grants':[{'scope':{'scopeType':'GLOBAL','ownerOemId':None},'countryCodes':['CN','VN'],'featureCodes':['TOU_PERIOD','RETAIL_TOU_TARIFF'],'operations':['READ']}]}
import os
app = FastAPI()
app.include_router(create_catalog_router(CatalogService(PostgresCatalogRepository(os.environ["TEST_DATABASE_URL"])),access_gate=CatalogAccessGate(lambda _:context,allow_test=True)))
client = TestClient(app)
area = "${uid(10)}"
month = client.get("/api/v2/catalog/tou-plans/effective", params={"countryCode": "VN", "priceAreaObjectId": area, "simulationMonth": "2025-07"})
assert month.status_code == 200, month.text
assert month.json()["status"] == "MISSING", month.text
assert month.json()["record"] is None, month.text
retail = client.get("/api/v1/catalog/retail-tou-tariffs/effective", params={"countryCode": "VN", "priceAreaObjectId": area, "billingPeriod": "2025-07", "usePurpose": "PRODUCTION", "voltageBand": "LT_6_KV"})
assert retail.status_code == 200, retail.text
assert retail.json()["status"] == "MISSING", retail.text
assert retail.json()["record"] is None, retail.text
print("API_MISSING_VERIFIED")
`], { encoding: "utf8", env: { ...process.env,
      PYTHONPATH: fileURLToPath(new URL("../../services/platform-api/src", import.meta.url)),
      TEST_DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/catalog_test` } });
    assert.equal(apiReadback.status, 0, `${apiReadback.stdout}\n${apiReadback.stderr}`);
    assert.match(apiReadback.stdout, /API_MISSING_VERIFIED/);
  } finally {
    docker(["rm", "--force", "--volumes", container], undefined, true);
  }
});
