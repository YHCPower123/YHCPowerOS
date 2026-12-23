import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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

test("one immutable business month per release preserves old validFrom and cascades on exact delete", async () => {
  const container = `yhcpower-business-month-${randomUUID()}`;
  try {
    docker(["run", "--detach", "--name", container, "--tmpfs", "/var/lib/postgresql/data",
      "-e", `POSTGRES_PASSWORD=${randomBytes(18).toString("hex")}`,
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
    for (let number = 17; number <= 37; number += 1) migration(container, number);
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
        ('${uid(1)}','PRICE_AREA','GLOBAL',now(),'${actor}'),
        ('${uid(2)}','PRICE_AREA','GLOBAL',now(),'${actor}'),
        ('${uid(3)}','PRICE_AREA','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES
        ('${uid(101)}','${uid(1)}',1,'DRAFT','2026-05-31 16:00+00',now(),'${actor}','1.0.0'),
        ('${uid(102)}','${uid(2)}',1,'DRAFT','2026-05-31 17:00+00',now(),'${actor}','1.0.0'),
        ('${uid(103)}','${uid(3)}',1,'DRAFT','2026-06-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES
        ('${uid(201)}','${uid(101)}','TEST_SOURCE','synthetic://china'),
        ('${uid(202)}','${uid(102)}','TEST_SOURCE','synthetic://vietnam'),
        ('${uid(203)}','${uid(103)}','TEST_SOURCE','synthetic://future-country');
      INSERT INTO price_area(release_id,price_area_code,display_name) VALUES
        ('${uid(101)}','CN_AREA','中国价区'),
        ('${uid(102)}','VN_AREA','越南价区'),
        ('${uid(103)}','XX_AREA','新国家价区');
      INSERT INTO public.catalog_price_area_country(price_area_object_id,country_code) VALUES
        ('${uid(1)}','CN'),('${uid(2)}','VN'),('${uid(3)}','XX');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}';`);
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${uid(5)}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(107)}','${uid(5)}',1,'DRAFT','2026-05-31 16:00+00',now(),'${actor}','4.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES ('${uid(207)}','${uid(107)}','TEST_SOURCE','synthetic://legacy-v4');
      INSERT INTO tou_plan_v4(release_id,price_area_object_id,price_area_release_id,
        display_name,user_category,user_type,billing_mode,voltage_level)
      VALUES ('${uid(107)}','${uid(1)}','${uid(101)}','legacy V4',
        '工商业用电','常规代理购电','单一制','1-10千伏');
      INSERT INTO tou_period_v4(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${uid(107)}',6,'ALL_DAYS',0,1440,'FLAT',1);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${uid(107)}';`);
    sql(container, `UPDATE public.catalog_price_area_country SET country_code='CN'
      WHERE price_area_object_id='${uid(2)}'`);
    const migrationFile = readdirSync(migrations).find((item) => item.startsWith("000038_") && item.endsWith(".up.sql"));
    assert.ok(migrationFile);
    const revisionBeforeFailure = Number(sql(container,
      "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true").stdout.trim());
    const wrongCountry = sql(container,
      readFileSync(new URL(migrationFile, `file:///${migrations.replaceAll("\\", "/")}/`), "utf8"), true);
    assert.notEqual(wrongCountry.status, 0);
    assert.match(wrongCountry.stderr, /BUSINESS_MONTH_BACKFILL_UNRESOLVED/);
    assert.equal(Number(sql(container,
      "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true").stdout.trim()),
    revisionBeforeFailure);
    sql(container, `UPDATE public.catalog_price_area_country SET country_code='VN'
      WHERE price_area_object_id='${uid(2)}'`);
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${uid(8)}','PRICE_AREA','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(108)}','${uid(8)}',1,'DRAFT','2026-05-31 16:00:00.5+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES ('${uid(208)}','${uid(108)}','TEST_SOURCE','synthetic://fractional-time');
      INSERT INTO price_area(release_id,price_area_code,display_name)
      VALUES ('${uid(108)}','FRACTIONAL_AREA','fractional historical time');
      INSERT INTO public.catalog_price_area_country(price_area_object_id,country_code)
      VALUES ('${uid(8)}','CN');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${uid(108)}';`);
    const fractionalTime = sql(container,
      readFileSync(new URL(migrationFile, `file:///${migrations.replaceAll("\\", "/")}/`), "utf8"), true);
    assert.notEqual(fractionalTime.status, 0);
    assert.match(fractionalTime.stderr, /BUSINESS_MONTH_BACKFILL_UNRESOLVED/);
    const fractionalPreview = JSON.parse(sql(container,
      `SELECT public.catalog_geo_base_delete_preview('${uid(108)}')`).stdout.trim());
    assert.equal(fractionalPreview.blocked, false);
    sql(container, `SELECT public.catalog_delete_geo_base_exact(
      '${uid(108)}','${fractionalPreview.fingerprint}','${actor}')`);
    const revisionBeforeSuccess = Number(sql(container,
      "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true").stdout.trim());
    migration(container, 38);
    assert.equal(Number(sql(container,
      "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true").stdout.trim()),
    revisionBeforeSuccess + 1);
    assert.equal(sql(container, `SELECT string_agg(business_month,',' ORDER BY release_id)
      FROM public.catalog_release_business_month`).stdout.trim(), "2026-06,2026-06,2026-06,2026-06");
    assert.equal(sql(container, `SELECT string_agg(to_char(valid_from AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI'),',' ORDER BY release_id)
      FROM public.catalog_release WHERE release_id IN ('${uid(101)}','${uid(102)}','${uid(103)}')`).stdout.trim(), "2026-05-31 16:00,2026-05-31 17:00,2026-06-01 00:00");
    const unauthorized = sql(container, `UPDATE public.catalog_release_business_month
      SET business_month='2026-07' WHERE release_id='${uid(101)}'`, true);
    assert.notEqual(unauthorized.status, 0);
    assert.match(unauthorized.stderr, /BUSINESS_MONTH_IMMUTABLE/);
    sql(container, `INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${uid(9)}','PRICE_AREA','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(109)}','${uid(9)}',1,'DRAFT','2026-06-01 00:00+00',now(),'${actor}','1.0.0');`);
    const remapPublished = sql(container, `UPDATE public.catalog_release_business_month
      SET release_id='${uid(109)}' WHERE release_id='${uid(103)}'`, true);
    assert.notEqual(remapPublished.status, 0);
    assert.match(remapPublished.stderr, /BUSINESS_MONTH_IMMUTABLE/);
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${uid(10)}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(112)}','${uid(10)}',1,'DRAFT','2026-06-01 00:00+00',now(),'${actor}','3.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES ('${uid(212)}','${uid(112)}','APPROVED_BASE_TABLE','synthetic://utc-v3');
      INSERT INTO tou_plan_v3(release_id,price_area_object_id,price_area_release_id,
        display_name,applicable_cities,applicable_user_categories,applicable_user_types)
      VALUES ('${uid(112)}','${uid(3)}','${uid(103)}','UTC V3',
        ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO tou_period_v3(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${uid(112)}',6,'ALL_DAYS',0,1440,'FLAT',1);
      INSERT INTO catalog_release_business_month(release_id,business_month)
      VALUES ('${uid(112)}','2026-06');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${uid(112)}';`);
    const utcV3StopPreview = JSON.parse(sql(container,
      `SELECT public.catalog_tou_monthly_stop_preview('${uid(112)}','2026-06')`).stdout.trim());
    assert.equal(utcV3StopPreview.blocked, false, JSON.stringify(utcV3StopPreview));
    assert.equal(JSON.parse(sql(container,
      `SELECT public.catalog_stop_tou_monthly('${uid(112)}','2026-06',
        '${utcV3StopPreview.fingerprint}','${actor}')`).stdout.trim()).status, "STOPPED");
    const utcV3DeletePreview = JSON.parse(sql(container,
      `SELECT public.catalog_tou_current_delete_preview('${uid(112)}')`).stdout.trim());
    assert.equal(utcV3DeletePreview.blocked, false, JSON.stringify(utcV3DeletePreview));
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${uid(11)}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(113)}','${uid(11)}',1,'DRAFT','2026-06-01 00:00+00',now(),'${actor}','3.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES ('${uid(213)}','${uid(113)}','APPROVED_BASE_TABLE','synthetic://v3-after-stop');
      INSERT INTO tou_plan_v3(release_id,price_area_object_id,price_area_release_id,
        display_name,applicable_cities,applicable_user_categories,applicable_user_types)
      VALUES ('${uid(113)}','${uid(3)}','${uid(103)}','V3 after stop',
        ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO tou_period_v3(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${uid(113)}',6,'ALL_DAYS',0,1440,'FLAT',1);
      INSERT INTO catalog_release_business_month(release_id,business_month)
      VALUES ('${uid(113)}','2026-06');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${uid(113)}';`);
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release
      WHERE release_id='${uid(113)}' AND status='PUBLISHED'`).stdout.trim(), "1");
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${uid(12)}','PROXY_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(114)}','${uid(12)}',1,'DRAFT','2026-06-01 00:00+00',now(),'${actor}','3.0.0');
      INSERT INTO proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,
        billing_period,tou_plan_release_id,currency,energy_unit,tax_included)
      VALUES ('${uid(114)}','${uid(3)}','${uid(103)}','2026-06','${uid(113)}',
        'CNY','CNY/kWh',true);`);
    const referencedV3Preview = JSON.parse(sql(container,
      `SELECT public.catalog_tou_current_delete_preview('${uid(113)}')`).stdout.trim());
    assert.equal(referencedV3Preview.references.proxyTariffV3, 1);
    assert.equal(referencedV3Preview.blocked, false, JSON.stringify(referencedV3Preview));
    sql(container, `SELECT public.catalog_delete_tou_current_exact(
      '${uid(113)}','${referencedV3Preview.fingerprint}','${actor}')`);
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release
      WHERE release_id='${uid(113)}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM proxy_tariff_v3
      WHERE release_id='${uid(114)}' AND tou_plan_release_id='${uid(113)}'`).stdout.trim(), "1");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_current_absence
      WHERE deleted_release_id='${uid(113)}' AND category_code='TOU_PLAN'`).stdout.trim(), "1");
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${uid(6)}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(110)}','${uid(6)}',1,'DRAFT','2026-06-01 00:00+00',now(),'${actor}','4.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES ('${uid(210)}','${uid(110)}','TEST_SOURCE','synthetic://utc-v4');
      INSERT INTO tou_plan_v4(release_id,price_area_object_id,price_area_release_id,
        display_name,user_category,user_type,billing_mode,voltage_level)
      VALUES ('${uid(110)}','${uid(1)}','${uid(101)}','UTC V4',
        '工商业用电','常规代理购电','单一制','35千伏');
      INSERT INTO tou_period_v4(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${uid(110)}',6,'ALL_DAYS',0,1440,'FLAT',1);
      INSERT INTO catalog_release_business_month(release_id,business_month)
      VALUES ('${uid(110)}','2026-06');`);
    sql(container, `UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${uid(110)}'`);
    const utcV4StopPreview = JSON.parse(sql(container,
      `SELECT public.catalog_tou_v4_monthly_stop_preview('${uid(110)}','2026-06')`).stdout.trim());
    assert.equal(utcV4StopPreview.blocked, false, JSON.stringify(utcV4StopPreview));
    assert.equal(JSON.parse(sql(container,
      `SELECT public.catalog_stop_tou_v4_monthly('${uid(110)}','2026-06',
        '${utcV4StopPreview.fingerprint}','${actor}')`).stdout.trim()).status, "STOPPED");
    const v4StopPreview = JSON.parse(sql(container,
      `SELECT public.catalog_tou_v4_monthly_stop_preview('${uid(107)}','2026-06')`).stdout.trim());
    assert.equal(v4StopPreview.blocked, false, JSON.stringify(v4StopPreview));
    sql(container, `SELECT public.catalog_stop_tou_v4_monthly('${uid(107)}','2026-06',
      '${v4StopPreview.fingerprint}','${actor}')`);
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${uid(7)}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(111)}','${uid(7)}',1,'DRAFT','2026-06-01 00:00+00',now(),'${actor}','4.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES ('${uid(211)}','${uid(111)}','TEST_SOURCE','synthetic://v4-republished-after-stop');
      INSERT INTO tou_plan_v4(release_id,price_area_object_id,price_area_release_id,
        display_name,user_category,user_type,billing_mode,voltage_level)
      VALUES ('${uid(111)}','${uid(1)}','${uid(101)}','V4 after stop',
        '工商业用电','常规代理购电','单一制','1-10千伏');
      INSERT INTO tou_period_v4(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${uid(111)}',6,'ALL_DAYS',0,1440,'FLAT',1);
      INSERT INTO catalog_release_business_month(release_id,business_month)
      VALUES ('${uid(111)}','2026-06');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${uid(111)}';`);
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release
      WHERE release_id='${uid(111)}' AND status='PUBLISHED'`).stdout.trim(), "1");
    sql(container, `
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(105)}','${uid(1)}',2,'DRAFT','2026-06-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES ('${uid(205)}','${uid(105)}','TEST_SOURCE','synthetic://same-month-different-timestamp');
      INSERT INTO price_area(release_id,price_area_code,display_name)
      VALUES ('${uid(105)}','CN_AREA','中国价区修订');
      INSERT INTO public.catalog_release_business_month(release_id,business_month)
      VALUES ('${uid(105)}','2026-06');`);
    const duplicateMonth = sql(container, `UPDATE catalog_release
      SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${uid(105)}'`, true);
    assert.notEqual(duplicateMonth.status, 0);
    assert.match(duplicateMonth.stderr, /CATALOG_FORMAL_BUSINESS_MONTH_CONFLICT/);
    const stopPreview = JSON.parse(sql(container,
      `SELECT public.catalog_geo_monthly_stop_preview('${uid(102)}','2026-06')`).stdout.trim());
    assert.equal(stopPreview.blocked, false);
    sql(container, `SELECT public.catalog_stop_geo_monthly('${uid(102)}','2026-06',
      '${stopPreview.fingerprint}','${actor}')`);
    sql(container, `
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(106)}','${uid(2)}',2,'DRAFT','2026-06-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES ('${uid(206)}','${uid(106)}','TEST_SOURCE','synthetic://republished-after-stop');
      INSERT INTO price_area(release_id,price_area_code,display_name)
      VALUES ('${uid(106)}','VN_AREA','越南价区重新发布');
      INSERT INTO public.catalog_release_business_month(release_id,business_month)
      VALUES ('${uid(106)}','2026-06');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${uid(106)}';`);
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release
      WHERE release_id='${uid(106)}' AND status='PUBLISHED'`).stdout.trim(), "1");
    const preview = JSON.parse(sql(container,
      `SELECT public.catalog_geo_base_delete_preview('${uid(101)}')`).stdout.trim());
    assert.equal(preview.blocked, false, JSON.stringify(preview));
    sql(container, `SELECT public.catalog_delete_geo_base_exact(
      '${uid(101)}','${preview.fingerprint}','${actor}')`);
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_release_business_month
      WHERE release_id='${uid(101)}'`).stdout.trim(), "0");
    sql(container, `INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${uid(4)}','PRICE_AREA','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(104)}','${uid(4)}',1,'DRAFT','2026-06-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO public.catalog_release_business_month(release_id,business_month)
      VALUES ('${uid(104)}','2026-06');`);
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_release_business_month
      WHERE release_id='${uid(104)}'`).stdout.trim(), "1");
    sql(container, `DELETE FROM catalog_release WHERE release_id='${uid(104)}'`);
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_release_business_month
      WHERE release_id='${uid(104)}'`).stdout.trim(), "0");
  } finally {
    docker(["rm", "--force", container], undefined, true);
  }
});
