import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const migrationDirectory = fileURLToPath(new URL("../../database/postgres/migrations/", import.meta.url));
const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

function docker(args, input, allowFailure = false) {
  const result = spawnSync("docker", args, { encoding: "utf8", input, shell: false });
  if (!allowFailure && result.status !== 0) {
    throw new Error(`${result.stdout}\n${result.stderr}`);
  }
  return result;
}

function sql(container, statement) {
  return docker(
    ["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
    statement,
  ).stdout.trim();
}

test("catalog migrations 000001–000035 replay from a clean database", async () => {
  const names = readdirSync(migrationDirectory)
    .filter((name) => /^0000\d{2}_.+\.up\.sql$/.test(name) && Number(name.slice(0, 6)) <= 19)
    .sort();
  assert.equal(names.length, 19);
  for (const name of names) {
    assert.ok(readdirSync(migrationDirectory).includes(name.replace(".up.sql", ".down.sql")), name);
  }

  const container = `yhcpower-catalog-baseline-${randomUUID()}`;
  const password = randomBytes(18).toString("hex");
  try {
    docker(["run", "--detach", "--name", container, "--tmpfs", "/var/lib/postgresql/data",
      "-p", "127.0.0.1::5432",
      "-e", `POSTGRES_PASSWORD=${password}`, "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (docker(["exec", container, "pg_isready", "-U", "postgres", "-d", "catalog_test"], undefined, true).status === 0) {
        ready = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.ok(ready, "Disposable catalog PostgreSQL did not become ready");
    const endpoint = docker(["port", container, "5432/tcp"]).stdout.trim().split("\n")[0];
    const hostPort = Number(endpoint.slice(endpoint.lastIndexOf(":") + 1));
    assert.ok(Number.isInteger(hostPort) && hostPort > 0);
    function readback(expectedStatus, areaId, expectedReleaseId = "") {
      const result = spawnSync("python", [join(repositoryRoot, "tests/integration/catalog_tou_monthly_readback.py")], {
        encoding: "utf8",
        env: { ...process.env,
          PYTHONPATH: join(repositoryRoot, "services/platform-api/src"),
          CATALOG_TEST_DSN: `postgresql://postgres:${password}@127.0.0.1:${hostPort}/catalog_test`,
          CATALOG_TEST_AREA_ID: areaId,
          CATALOG_TEST_EXPECTED_STATUS: expectedStatus,
          CATALOG_TEST_EXPECTED_RELEASE_ID: expectedReleaseId },
      });
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    }
    sql(container, "CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;");
    for (const name of names) {
      sql(container, readFileSync(new URL(name, `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
      if (name.startsWith("000010_")) {
        sql(container, "ALTER TABLE public.catalog_ui_generation OWNER TO yhcpower_app;");
      }
    }
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "19");
    assert.equal(sql(container, "SELECT to_regclass('public.tou_price_area_source') IS NOT NULL"), "t");
    assert.equal(sql(container, "SELECT to_regprocedure('public.catalog_delete_proxy_v22_exact(uuid,text,uuid)') IS NOT NULL"), "t");
    sql(container, readFileSync(new URL("000020_tou_exact_dedup.up.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "20");
    sql(container, readFileSync(new URL("000021_catalog_formal_identity_guard.up.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "21");
    sql(container, readFileSync(new URL("000022_catalog_current_absence.up.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "22");
    const offMonth = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"], `INSERT INTO public.catalog_current_absence
      (absence_id,category_code,scope_type,business_key,valid_from,deleted_release_id,deleted_by)
      VALUES (gen_random_uuid(),'TOU_PLAN','GLOBAL',jsonb_build_object('sourcePriceAreaObjectId',gen_random_uuid()::text),
        '2026-07-15 00:00:00+08',gen_random_uuid(),gen_random_uuid())`, true);
    assert.notEqual(offMonth.status, 0);
    assert.match(offMonth.stderr, /catalog_current_absence_tou_month_ck/);
    sql(container, readFileSync(new URL("000023_catalog_tou_current_delete.up.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "23");
    sql(container, readFileSync(new URL("000023_catalog_tou_current_delete.down.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "22");
    assert.equal(sql(container, "SELECT has_table_privilege('yhcpower_catalog_delete_owner','public.tou_price_area_source','UPDATE')"), "f");
    sql(container, readFileSync(new URL("000022_catalog_current_absence.down.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "21");
    sql(container, readFileSync(new URL("000021_catalog_formal_identity_guard.down.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "20");
    sql(container, readFileSync(new URL("000020_tou_exact_dedup.down.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "19");
    for (let version = 20; version <= 23; version += 1) {
      const name = readdirSync(migrationDirectory).find(item => item.startsWith(String(version).padStart(6, "0") + "_") && item.endsWith(".up.sql"));
      assert.ok(name, `missing migration ${version}`);
      sql(container, readFileSync(new URL(name, `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    }
    for (let version = 24; version <= 29; version += 1) {
      const name = readdirSync(migrationDirectory).find(item => item.startsWith(String(version).padStart(6, "0") + "_") && item.endsWith(".up.sql"));
      assert.ok(name, `missing migration ${version}`);
      sql(container, readFileSync(new URL(name, `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    }
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "29");
    sql(container, "GRANT SELECT ON ALL TABLES IN SCHEMA public TO yhcpower_app;");
    sql(container, "GRANT UPDATE ON public.catalog_object,public.catalog_release TO yhcpower_app;");
    const preUpgradeActor = randomUUID();
    const preUpgradeAreaObject = randomUUID();
    const preUpgradeAreaRelease = randomUUID();
    const preUpgradeTouObject = randomUUID();
    const preUpgradeTouRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${preUpgradeAreaObject}','PRICE_AREA','GLOBAL',now(),'${preUpgradeActor}'),
             ('${preUpgradeTouObject}','TOU_PLAN','GLOBAL',now(),'${preUpgradeActor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${preUpgradeAreaRelease}','${preUpgradeAreaObject}',1,'DRAFT','2026-01-01 00:00:00+08',now(),'${preUpgradeActor}','1.0.0'),
             ('${preUpgradeTouRelease}','${preUpgradeTouObject}',1,'DRAFT','2026-07-01 00:00:00+08',now(),'${preUpgradeActor}','3.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${preUpgradeAreaRelease}','MANUAL','pre-v4-area'),
             (gen_random_uuid(),'${preUpgradeTouRelease}','MANUAL','pre-v4-tou');
      INSERT INTO public.price_area(release_id,price_area_code,display_name)
      VALUES ('${preUpgradeAreaRelease}','PRE_V4_AREA','Pre-V4 area');
      INSERT INTO public.tou_plan_v3(release_id,price_area_object_id,price_area_release_id,display_name,applicable_cities,applicable_user_categories,applicable_user_types)
      VALUES ('${preUpgradeTouRelease}','${preUpgradeAreaObject}','${preUpgradeAreaRelease}','Pre-V4 TOU',ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO public.tou_period_v3(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${preUpgradeTouRelease}',7,'ALL_DAYS',0,1440,'FLAT',1);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${preUpgradeActor}'
      WHERE release_id IN ('${preUpgradeAreaRelease}','${preUpgradeTouRelease}');`);
    assert.equal(sql(container, `SELECT release.release_id FROM public.catalog_release release
      JOIN public.tou_plan_v3 plan USING(release_id)
      WHERE plan.price_area_object_id='${preUpgradeAreaObject}' AND release.status='PUBLISHED'`), preUpgradeTouRelease);
    for (let version = 30; version <= 31; version += 1) {
      const name = readdirSync(migrationDirectory).find(item => item.startsWith(String(version).padStart(6, "0") + "_") && item.endsWith(".up.sql"));
      assert.ok(name, `missing migration ${version}`);
      sql(container, readFileSync(new URL(name, `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    }
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "31");
    assert.equal(sql(container, "SELECT to_regclass('public.tou_plan_v4') IS NOT NULL"), "t");
    assert.equal(sql(container, "SELECT to_regprocedure('public.catalog_stop_tou_monthly(uuid,text,text,uuid)') IS NOT NULL"), "t");
    assert.equal(sql(container, "SELECT has_function_privilege('yhcpower_runtime','public.catalog_stop_tou_monthly(uuid,text,text,uuid)','EXECUTE')"), "f");
    // The disposable runner applies migrations as postgres; production owns
    // catalog tables as yhcpower_app, which owns the SECURITY DEFINER guards.
    sql(container, "GRANT SELECT ON ALL TABLES IN SCHEMA public TO yhcpower_app;");
    sql(container, "GRANT UPDATE ON public.catalog_object,public.catalog_release TO yhcpower_app;");
    readback("RESOLVED", preUpgradeAreaObject, preUpgradeTouRelease);
    const actor = randomUUID();
    const areaObject = randomUUID();
    const areaRelease = randomUUID();
    const touObject = randomUUID();
    const touRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${areaObject}','PRICE_AREA','GLOBAL',now(),'${actor}'),
             ('${touObject}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,published_at,published_by,schema_version)
      VALUES ('${areaRelease}','${areaObject}',1,'DRAFT','2026-01-01 00:00:00+08',now(),'${actor}',NULL,NULL,'1.0.0'),
             ('${touRelease}','${touObject}',1,'DRAFT','2026-07-01 00:00:00+08',now(),'${actor}',NULL,NULL,'3.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${areaRelease}','MANUAL','test-area'),
             (gen_random_uuid(),'${touRelease}','MANUAL','test-tou');
      INSERT INTO public.price_area(release_id,price_area_code,display_name)
      VALUES ('${areaRelease}','TEST_AREA','Test area');
      INSERT INTO public.tou_plan_v3(release_id,price_area_object_id,price_area_release_id,display_name,applicable_cities,applicable_user_categories,applicable_user_types)
      VALUES ('${touRelease}','${areaObject}','${areaRelease}','Test TOU',ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO public.tou_period_v3(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${touRelease}',7,'ALL_DAYS',0,1440,'FLAT',1);
      -- Deliberately skew application time; only DB order may decide restoration.
      UPDATE public.catalog_release SET status='PUBLISHED',
        published_at=CASE WHEN release_id='${touRelease}'
          THEN '2099-01-01 00:00:00+00'::timestamptz ELSE now() END,
        published_by='${actor}'
      WHERE release_id IN ('${areaRelease}','${touRelease}');`);
    const exceptionObject = randomUUID();
    const exceptionRelease = randomUUID();
    const duplicateObject = randomUUID();
    const duplicateRelease = randomUUID();
    const exceptionSetup = `
      INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${exceptionObject}','TOU_PLAN','GLOBAL',now(),'${actor}'),
             ('${duplicateObject}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${exceptionRelease}','${exceptionObject}',1,'DRAFT','2026-07-01 00:00:00+08',now(),'${actor}','4.0.0'),
             ('${duplicateRelease}','${duplicateObject}',1,'DRAFT','2026-07-01 00:00:00+08',now(),'${actor}','4.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${exceptionRelease}','MANUAL','exception-source'),
             (gen_random_uuid(),'${duplicateRelease}','MANUAL','duplicate-exception-source');
      INSERT INTO public.tou_plan_v4(release_id,price_area_object_id,price_area_release_id,display_name,user_category,user_type,billing_mode,voltage_level)
      VALUES ('${exceptionRelease}','${areaObject}','${areaRelease}','Exact exception','工商业用电','常规代理购电','单一制','1-10千伏'),
             ('${duplicateRelease}','${areaObject}','${areaRelease}','Duplicate exact','工商业用电','常规代理购电','单一制','1-10千伏');
      INSERT INTO public.tou_period_v4(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${exceptionRelease}',7,'ALL_DAYS',0,1440,'PEAK',1),
             ('${duplicateRelease}',7,'ALL_DAYS',0,1440,'SHARP',1);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${exceptionRelease}';`;
    assert.equal(sql(container, `BEGIN; ${exceptionSetup}
      SELECT status FROM public.catalog_release WHERE release_id='${exceptionRelease}'; ROLLBACK;`).split("\n")[0], "PUBLISHED");
    for (const [caseName, validFrom, validTo] of [
      ["midmonth-start", "2026-07-15 00:00:00+08", "NULL"],
      ["midmonth-end", "2026-07-01 00:00:00+08", "'2026-07-15 00:00:00+08'"],
    ]) {
      const invalidObject = randomUUID();
      const invalidRelease = randomUUID();
      const attempt = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"], `
        BEGIN;
        INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
          VALUES ('${invalidObject}','TOU_PLAN','GLOBAL',now(),'${actor}');
        INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,schema_version)
          VALUES ('${invalidRelease}','${invalidObject}',1,'DRAFT','${validFrom}',${validTo},now(),'${actor}','4.0.0');
        INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
          VALUES (gen_random_uuid(),'${invalidRelease}','MANUAL','${caseName}');
        INSERT INTO public.tou_plan_v4(release_id,price_area_object_id,price_area_release_id,display_name,user_category,user_type,billing_mode,voltage_level)
          VALUES ('${invalidRelease}','${areaObject}','${areaRelease}','Boundary rejection','工商业用电','1.5倍代理购电','单一制','1-10千伏');
        INSERT INTO public.tou_period_v4(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
          VALUES ('${invalidRelease}',7,'ALL_DAYS',0,1440,'PEAK',1);
        UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
          WHERE release_id='${invalidRelease}';
        ROLLBACK;`, true);
      assert.notEqual(attempt.status, 0, `${caseName} unexpectedly published`);
      assert.match(attempt.stderr, /TOU_V4_MONTH_BOUNDARY_REQUIRED/, caseName);
    }
    const duplicateException = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `BEGIN; ${exceptionSetup}
       UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
       WHERE release_id='${duplicateRelease}'; ROLLBACK;`, true);
    assert.notEqual(duplicateException.status, 0);
    assert.match(duplicateException.stderr, /CURRENT_FORMAL_VALUE_CONFLICT/);
    const dependentObject = randomUUID();
    const dependentRelease = randomUUID();
    const laterDependentObject = randomUUID();
    const laterDependentRelease = randomUUID();
    const unscopedDependentObject = randomUUID();
    const unscopedDependentRelease = randomUUID();
    const crossAreaDependentObject = randomUUID();
    const crossAreaDependentRelease = randomUUID();
    const octoberExceptionObject = randomUUID();
    const octoberExceptionRelease = randomUUID();
    const v4DeleteRoundTrip = sql(container, `BEGIN; ${exceptionSetup}
      INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${octoberExceptionObject}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${octoberExceptionRelease}','${octoberExceptionObject}',1,'DRAFT','2026-10-01 00:00:00+08',now(),'${actor}','4.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${octoberExceptionRelease}','MANUAL','october-exception-source');
      INSERT INTO public.tou_plan_v4(release_id,price_area_object_id,price_area_release_id,display_name,user_category,user_type,billing_mode,voltage_level)
      VALUES ('${octoberExceptionRelease}','${areaObject}','${areaRelease}','October exception',
        '工商业用电','常规代理购电','单一制','1-10千伏');
      INSERT INTO public.tou_period_v4(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${octoberExceptionRelease}',10,'ALL_DAYS',0,1440,'SHARP',1);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${octoberExceptionRelease}';
      INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${dependentObject}','PROXY_TARIFF','GLOBAL',now(),'${actor}'),
             ('${laterDependentObject}','PROXY_TARIFF','GLOBAL',now(),'${actor}'),
             ('${unscopedDependentObject}','PROXY_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${dependentRelease}','${dependentObject}',1,'DRAFT','2026-07-01 00:00:00+08',now(),'${actor}','3.0.0'),
             ('${laterDependentRelease}','${laterDependentObject}',1,'DRAFT','2026-10-01 00:00:00+08',now(),'${actor}','3.0.0'),
             ('${unscopedDependentRelease}','${unscopedDependentObject}',1,'DRAFT','2026-07-01 00:00:00+08',now(),'${actor}','3.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${dependentRelease}','MANUAL','dependent-proxy'),
             (gen_random_uuid(),'${laterDependentRelease}','MANUAL','later-dependent-proxy'),
             (gen_random_uuid(),'${unscopedDependentRelease}','MANUAL','unscoped-dependent-proxy');
      INSERT INTO public.proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,
        user_category,user_type,billing_mode,voltage_level,billing_period,tou_plan_release_id,
        currency,energy_unit,tax_included)
      VALUES ('${dependentRelease}','${areaObject}','${areaRelease}',
        '工商业用电','常规代理购电','单一制','1-10千伏','2026-07','${exceptionRelease}',
        'CNY','CNY/kWh',true),
        ('${laterDependentRelease}','${areaObject}','${areaRelease}',
        '工商业用电','常规代理购电','单一制','1-10千伏','2026-10','${exceptionRelease}',
        'CNY','CNY/kWh',true),
        ('${unscopedDependentRelease}','${areaObject}','${areaRelease}',
        '工商业用电','常规代理购电','单一制','1-10千伏',NULL,'${exceptionRelease}',
        'CNY','CNY/kWh',true);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id IN ('${dependentRelease}','${laterDependentRelease}',
        '${unscopedDependentRelease}');
      SAVEPOINT cross_area_reference;
      INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${crossAreaDependentObject}','PROXY_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${crossAreaDependentRelease}','${crossAreaDependentObject}',1,'DRAFT',
        '2026-07-01 00:00:00+08',now(),'${actor}','3.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${crossAreaDependentRelease}','MANUAL','cross-area-reference');
      INSERT INTO public.proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,
        user_category,user_type,billing_mode,voltage_level,billing_period,tou_plan_release_id,
        currency,energy_unit,tax_included)
      VALUES ('${crossAreaDependentRelease}','${preUpgradeAreaObject}','${preUpgradeAreaRelease}',
        '工商业用电','常规代理购电','单一制','1-10千伏','2026-07','${exceptionRelease}',
        'CNY','CNY/kWh',true);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${crossAreaDependentRelease}';
      DO $crossarea$ DECLARE p jsonb; BEGIN
        p := public.catalog_tou_v4_current_delete_preview('${exceptionRelease}');
        IF jsonb_array_length(p->'dependencies')<>4 OR
           NOT (p->>'blocked')::boolean OR
           NOT coalesce(p->'blockedReasons' ? 'CROSS_PRICE_AREA_DEPENDENCY',false) THEN
          RAISE EXCEPTION 'V4_CROSS_AREA_PREVIEW_INCORRECT: %',p;
        END IF;
      END $crossarea$;
      ROLLBACK TO SAVEPOINT cross_area_reference;
      DO $v4check$ DECLARE p jsonb; s jsonb; d jsonb; BEGIN
        s := public.catalog_tou_v4_monthly_stop_preview('${exceptionRelease}','2026-07');
        IF (s->>'blocked')::boolean THEN RAISE EXCEPTION 'V4_STOP_PREVIEW_INCORRECT: %',s; END IF;
        s := public.catalog_stop_tou_v4_monthly(
          '${exceptionRelease}','2026-07',s->>'fingerprint','${actor}');
        IF s->>'status'<>'STOPPED' THEN RAISE EXCEPTION 'V4_STOP_INCORRECT: %',s; END IF;
        p := public.catalog_tou_v4_current_delete_preview('${exceptionRelease}');
        IF jsonb_array_length(p->'dependencies')<>3 OR (p->>'blocked')::boolean THEN
          RAISE EXCEPTION 'V4_PREVIEW_INCORRECT: %',p;
        END IF;
        IF (p->>'nextFormalValidFrom')::timestamptz IS DISTINCT FROM
           '2026-10-01 00:00:00+08'::timestamptz THEN
          RAISE EXCEPTION 'V4_SUCCESSOR_PREVIEW_INCORRECT: %',p;
        END IF;
        d := public.catalog_delete_tou_v4_current_exact(
          '${exceptionRelease}',p->>'fingerprint','${actor}');
        IF d->>'status'<>'DELETED' OR
           EXISTS(SELECT 1 FROM public.catalog_release WHERE release_id IN
             ('${exceptionRelease}','${dependentRelease}','${laterDependentRelease}',
              '${unscopedDependentRelease}')) OR
           NOT EXISTS(SELECT 1 FROM public.tou_v4_boundary WHERE
             target_release_id='${exceptionRelease}' AND boundary_reason='DELETED'
             AND valid_to='2026-10-01 00:00:00+08'::timestamptz) OR
           NOT EXISTS(SELECT 1 FROM public.catalog_release WHERE
             release_id='${octoberExceptionRelease}' AND status='PUBLISHED') THEN
          RAISE EXCEPTION 'V4_DELETE_INCORRECT: %',d;
        END IF;
      END $v4check$;
      SELECT 'V4_EXACT_DEPENDENCY_DELETE_OK'; ROLLBACK;`);
    assert.match(v4DeleteRoundTrip, /V4_EXACT_DEPENDENCY_DELETE_OK/);
    const unstoppedObject = randomUUID();
    const unstoppedRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${unstoppedObject}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,published_at,published_by,schema_version)
      VALUES ('${unstoppedRelease}','${unstoppedObject}',1,'DRAFT','2026-07-01 00:00:00+08',now(),'${actor}',NULL,NULL,'3.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${unstoppedRelease}','MANUAL','duplicate-before-stop');
      INSERT INTO public.tou_plan_v3(release_id,price_area_object_id,price_area_release_id,display_name,applicable_cities,applicable_user_categories,applicable_user_types)
      VALUES ('${unstoppedRelease}','${areaObject}','${areaRelease}','Duplicate TOU',ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]);`);
    const unstoppedPublish = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}' WHERE release_id='${unstoppedRelease}'`, true);
    assert.notEqual(unstoppedPublish.status, 0);
    assert.match(unstoppedPublish.stderr, /CURRENT_FORMAL_VALUE_CONFLICT/);
    const beforeStopPreview = JSON.parse(sql(container, `SELECT public.catalog_tou_current_delete_preview('${touRelease}')`));
    assert.deepEqual(beforeStopPreview.monthlyStops, []);
    const stopPreview = JSON.parse(sql(container, `SELECT public.catalog_tou_monthly_stop_preview('${touRelease}','2026-07')`));
    assert.equal(stopPreview.blocked, false);
    assert.equal(stopPreview.sourcePriceAreaObjectId, areaObject);
    const stopped = JSON.parse(sql(container, `SELECT public.catalog_stop_tou_monthly('${touRelease}','2026-07','${stopPreview.fingerprint}','${actor}')`));
    assert.equal(stopped.status, "STOPPED");
    assert.equal(stopped.effectiveMonth, "2026-07");
    readback("STOPPED", areaObject);
    assert.equal(sql(container, `SELECT (release.tou_publish_order<stop.stop_order)::text
      FROM public.catalog_release release JOIN public.catalog_tou_monthly_stop stop
        ON stop.target_release_id=release.release_id WHERE release.release_id='${touRelease}'`), "true");
    assert.equal(sql(container, `SELECT valid_from AT TIME ZONE 'Asia/Shanghai' FROM public.catalog_tou_monthly_stop WHERE target_release_id='${touRelease}'`), "2026-07-01 00:00:00");
    const afterStopPreview = JSON.parse(sql(container, `SELECT public.catalog_tou_current_delete_preview('${touRelease}')`));
    assert.equal(afterStopPreview.monthlyStops.length, 1);
    assert.notEqual(afterStopPreview.fingerprint, beforeStopPreview.fingerprint);
    const staleDelete = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `SELECT public.catalog_delete_tou_current_exact('${touRelease}','${beforeStopPreview.fingerprint}','${actor}')`, true);
    assert.notEqual(staleDelete.status, 0);
    assert.match(staleDelete.stderr, /CATALOG_DELETE_SELECTION_CHANGED/);
    const unsafeRollback = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      readFileSync(new URL("000029_catalog_tou_monthly_stop.down.sql", `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"), true);
    assert.notEqual(unsafeRollback.status, 0);
    assert.match(unsafeRollback.stderr, /CATALOG_MONTHLY_STOP_ROLLBACK_REQUIRES_REVIEW/);
    const restoredObject = randomUUID();
    const restoredRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${restoredObject}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,published_at,published_by,schema_version)
      VALUES ('${restoredRelease}','${restoredObject}',1,'DRAFT','2026-07-01 00:00:00+08',now(),'${actor}',NULL,NULL,'3.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${restoredRelease}','MANUAL','same-month-restore');
      INSERT INTO public.tou_plan_v3(release_id,price_area_object_id,price_area_release_id,display_name,applicable_cities,applicable_user_categories,applicable_user_types)
      VALUES ('${restoredRelease}','${areaObject}','${areaRelease}','Restored TOU',ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO public.tou_period_v3(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${restoredRelease}',7,'ALL_DAYS',0,1440,'FLAT',1);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at='2000-01-01 00:00:00+00',published_by='${actor}'
      WHERE release_id='${restoredRelease}';`);
    readback("RESOLVED", areaObject, restoredRelease);
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_release WHERE release_id IN ('${touRelease}','${restoredRelease}') AND status='PUBLISHED'`), "2");
    assert.equal(sql(container, `SELECT (release.tou_publish_order>stop.stop_order)::text
      FROM public.catalog_release release JOIN public.catalog_tou_monthly_stop stop
        ON stop.source_price_area_object_id='${areaObject}' WHERE release.release_id='${restoredRelease}'`), "true");
    const secondStopPreview = JSON.parse(sql(container, `SELECT public.catalog_tou_monthly_stop_preview('${restoredRelease}','2026-07')`));
    assert.equal(secondStopPreview.blocked, false);
    assert.equal(JSON.parse(sql(container, `SELECT public.catalog_stop_tou_monthly('${restoredRelease}','2026-07','${secondStopPreview.fingerprint}','${actor}')`)).status, "STOPPED");
    readback("STOPPED", areaObject);
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_tou_monthly_stop WHERE source_price_area_object_id='${areaObject}' AND valid_from='2026-07-01 00:00:00+08'`), "2");
    const afterRestorePreview = JSON.parse(sql(container, `SELECT public.catalog_tou_current_delete_preview('${touRelease}')`));
    const deleted = JSON.parse(sql(container, `SELECT public.catalog_delete_tou_current_exact('${touRelease}','${afterRestorePreview.fingerprint}','${actor}')`));
    assert.equal(deleted.status, "DELETED");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_tou_monthly_stop WHERE target_release_id='${touRelease}'`), "0");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_current_absence WHERE deleted_release_id='${touRelease}'`), "1");
    const restoredDeletePreview = JSON.parse(sql(container, `SELECT public.catalog_tou_current_delete_preview('${restoredRelease}')`));
    assert.equal(JSON.parse(sql(container, `SELECT public.catalog_delete_tou_current_exact('${restoredRelease}','${restoredDeletePreview.fingerprint}','${actor}')`)).status, "DELETED");
    readback("MISSING", areaObject);
    sql(container, readFileSync(new URL("000031_tou_dimensional_applicability.down.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    sql(container, readFileSync(new URL("000030_catalog_data_revision.down.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    sql(container, readFileSync(new URL("000029_catalog_tou_monthly_stop.down.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "28");
    for (let version = 29; version <= 31; version += 1) {
      const name = readdirSync(migrationDirectory).find(item => item.startsWith(String(version).padStart(6, "0") + "_") && item.endsWith(".up.sql"));
      assert.ok(name, `missing migration ${version}`);
      sql(container, readFileSync(new URL(name, `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    }
    const sharedSourceArea = randomUUID();
    const sharedSourceRelease = randomUUID();
    const targetAreaA = randomUUID();
    const targetReleaseA = randomUUID();
    const targetAreaB = randomUUID();
    const targetReleaseB = randomUUID();
    const sharedV3Object = randomUUID();
    const sharedV3Release = randomUUID();
    const julyV4Object = randomUUID();
    const julyV4Release = randomUUID();
    const octoberV4Object = randomUUID();
    const octoberV4Release = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${sharedSourceArea}','PRICE_AREA','GLOBAL',now(),'${actor}'),
             ('${targetAreaA}','PRICE_AREA','GLOBAL',now(),'${actor}'),
             ('${targetAreaB}','PRICE_AREA','GLOBAL',now(),'${actor}'),
             ('${sharedV3Object}','TOU_PLAN','GLOBAL',now(),'${actor}'),
             ('${julyV4Object}','TOU_PLAN','GLOBAL',now(),'${actor}'),
             ('${octoberV4Object}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${sharedSourceRelease}','${sharedSourceArea}',1,'DRAFT','2026-01-01 00:00:00+08',now(),'${actor}','1.0.0'),
             ('${targetReleaseA}','${targetAreaA}',1,'DRAFT','2026-01-01 00:00:00+08',now(),'${actor}','1.0.0'),
             ('${targetReleaseB}','${targetAreaB}',1,'DRAFT','2026-01-01 00:00:00+08',now(),'${actor}','1.0.0'),
             ('${sharedV3Release}','${sharedV3Object}',1,'DRAFT','2026-01-01 00:00:00+08',now(),'${actor}','3.0.0'),
             ('${julyV4Release}','${julyV4Object}',1,'DRAFT','2026-07-01 00:00:00+08',now(),'${actor}','4.0.0'),
             ('${octoberV4Release}','${octoberV4Object}',1,'DRAFT','2026-10-01 00:00:00+08',now(),'${actor}','4.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      SELECT gen_random_uuid(),release_id,
        CASE WHEN release_id='${sharedV3Release}' THEN 'APPROVED_BASE_TABLE' ELSE 'MANUAL' END,
        'committed-readback'
      FROM public.catalog_release WHERE release_id IN
        ('${sharedSourceRelease}','${targetReleaseA}','${targetReleaseB}',
         '${sharedV3Release}','${julyV4Release}','${octoberV4Release}');
      INSERT INTO public.price_area(release_id,price_area_code,display_name)
      VALUES ('${sharedSourceRelease}','SHARED_SOURCE','Shared source'),
             ('${targetReleaseA}','TARGET_A','Target A'),
             ('${targetReleaseB}','TARGET_B','Target B');
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id IN ('${sharedSourceRelease}','${targetReleaseA}','${targetReleaseB}');
      INSERT INTO public.tou_price_area_source(target_price_area_object_id,source_price_area_object_id)
      VALUES ('${targetAreaA}','${sharedSourceArea}'),('${targetAreaB}','${sharedSourceArea}');
      INSERT INTO public.tou_plan_v3(release_id,price_area_object_id,price_area_release_id,display_name,applicable_cities,applicable_user_categories,applicable_user_types)
      VALUES ('${sharedV3Release}','${sharedSourceArea}','${sharedSourceRelease}','Shared default',
        ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO public.tou_period_v3(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${sharedV3Release}',7,'ALL_DAYS',0,1440,'FLAT',1),
             ('${sharedV3Release}',8,'ALL_DAYS',0,1440,'FLAT',2),
             ('${sharedV3Release}',10,'ALL_DAYS',0,1440,'FLAT',3);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${sharedV3Release}';
      INSERT INTO public.tou_plan_v4(release_id,price_area_object_id,price_area_release_id,display_name,user_category,user_type,billing_mode,voltage_level)
      VALUES ('${julyV4Release}','${targetAreaA}','${targetReleaseA}','July exact','工商业用电','常规代理购电','单一制','1-10千伏'),
             ('${octoberV4Release}','${targetAreaA}','${targetReleaseA}','October exact','工商业用电','常规代理购电','单一制','1-10千伏');
      INSERT INTO public.tou_period_v4(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${julyV4Release}',7,'ALL_DAYS',0,1440,'PEAK',1),
             ('${octoberV4Release}',10,'ALL_DAYS',0,1440,'SHARP',1);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
       WHERE release_id='${julyV4Release}';`);
    function readCommittedTou() {
      const code = `import asyncio,json,os,tempfile
from pathlib import Path
import asyncpg
from jsonschema import Draft202012Validator,FormatChecker
from yhcpower_platform.catalog_distribution.artifacts import ArtifactStore
from yhcpower_platform.catalog_distribution.snapshot import read_formal_snapshot
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService
class PreCountryMigrationRepository(PostgresCatalogRepository):
    async def get_price_area_locale(self, price_area_object_id):
        return {'countryCode':'CN','timeZone':'Asia/Shanghai'}
async def main():
    service=CatalogService(PreCountryMigrationRepository(os.environ['CATALOG_TEST_DSN']))
    exact={'user_category':'工商业用电','user_type':'常规代理购电','billing_mode':'单一制','voltage_level':'1-10千伏'}
    cases=[('a_july',os.environ['AREA_A'],'2026-07',exact),('a_august',os.environ['AREA_A'],'2026-08',exact),('a_october',os.environ['AREA_A'],'2026-10',exact),('b_july',os.environ['AREA_B'],'2026-07',exact),('b_october',os.environ['AREA_B'],'2026-10',exact),('a_other',os.environ['AREA_A'],'2026-07',{**exact,'voltage_level':'35千伏'})]
    results={}
    for key,area,month,dims in cases:
        value=await service.select_price_area_effective('tou-plans',area,month,country_code='CN',**dims)
        results[key]={'status':value['status'],'releaseId':value['record']['release']['releaseId'] if value['record'] else None,'matchType':value.get('matchType')}
    connection=await asyncpg.connect(os.environ['CATALOG_TEST_DSN'])
    try:
        formal=await read_formal_snapshot(connection)
    finally:
        await connection.close()
    with tempfile.TemporaryDirectory(prefix='yhcpower-v2-package-') as directory:
        store=ArtifactStore(Path(directory))
        manifest=store.publish(formal,current_revision=lambda:formal['revision'])
        assert manifest['contractVersion']=='2.0.0'
        schema=json.loads(Path(os.environ['CATALOG_V2_SCHEMA']).read_text(encoding='utf-8'))
        validator=Draft202012Validator(schema,format_checker=FormatChecker())
        validator.validate(manifest)
        chunks={entry['catalogType']:json.loads(store.chunk(manifest['packageId'],entry['chunkId'])) for entry in manifest['chunks']}
        for chunk in chunks.values(): validator.validate(chunk)
        tou=chunks['tou-plans']
        mappings={item['targetPriceAreaObjectId']:item['sourcePriceAreaObjectId'] for item in tou['sourceMappings']}
        packaged={}
        for key,area,month,dims in cases:
            source_area=mappings.get(area,area)
            relevant_boundaries=[item for item in tou['v4Boundaries'] if item['targetPriceAreaObjectId']==area]
            value=service._select_price_area_effective_from_records(tou['records'],'tou-plans',area,month,
                source_price_area_object_id=source_area,absences=relevant_boundaries,**dims)
            packaged[key]={'status':value['status'],'releaseId':value['record']['release']['releaseId'] if value['record'] else None,'matchType':value.get('matchType')}
        assert packaged==results,(packaged,results)
        print(json.dumps({'results':results,'packageId':manifest['packageId'],'revision':manifest['formalRevision'],
                          'v4BoundaryCount':len(tou['v4Boundaries'])}))
asyncio.run(main())`;
      const result = spawnSync("python", ["-c", code], { encoding: "utf8", env: {
        ...process.env, PYTHONPATH: join(repositoryRoot, "services/platform-api/src"),
        CATALOG_TEST_DSN: `postgresql://postgres:${password}@127.0.0.1:${hostPort}/catalog_test`,
        AREA_A: targetAreaA, AREA_B: targetAreaB,
        CATALOG_V2_SCHEMA: join(repositoryRoot, "contracts/catalog/data-distribution/v2/schema.json"),
      } });
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
      return JSON.parse(result.stdout.trim());
    }
    const beforeDelete = readCommittedTou();
    assert.match(beforeDelete.packageId, /^[0-9a-f]{64}$/);
    assert.deepEqual(beforeDelete.results, {
      a_july: {status: "RESOLVED", releaseId: julyV4Release, matchType: "EXACT_COMBINATION"},
      a_august: {status: "MISSING", releaseId: julyV4Release, matchType: "EXACT_COMBINATION"},
      a_october: {status: "MISSING", releaseId: julyV4Release, matchType: "EXACT_COMBINATION"},
      b_july: {status: "RESOLVED", releaseId: sharedV3Release, matchType: "AREA_DEFAULT"},
      b_october: {status: "RESOLVED", releaseId: sharedV3Release, matchType: "AREA_DEFAULT"},
      a_other: {status: "RESOLVED", releaseId: sharedV3Release, matchType: "AREA_DEFAULT"},
    });
    const stopBeforeDelete = JSON.parse(sql(container,
      `SELECT public.catalog_tou_v4_monthly_stop_preview('${julyV4Release}','2026-08')`));
    assert.equal(stopBeforeDelete.blocked, false);
    assert.equal(JSON.parse(sql(container,
      `SELECT public.catalog_stop_tou_v4_monthly('${julyV4Release}','2026-08',
        '${stopBeforeDelete.fingerprint}','${actor}')`)).status, "STOPPED");
    const afterStop = readCommittedTou();
    assert.deepEqual(afterStop.results.a_august,
      {status: "STOPPED", releaseId: null, matchType: "EXACT_COMBINATION"});
    assert.deepEqual(afterStop.results.a_october,
      {status: "STOPPED", releaseId: null, matchType: "EXACT_COMBINATION"});
    assert.equal(sql(container, `SELECT count(*) FROM public.tou_v4_boundary
      WHERE target_release_id='${julyV4Release}' AND boundary_reason='STOPPED' AND valid_to IS NULL`), "1");
    sql(container, `UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${octoberV4Release}'`);
    const afterResumption = readCommittedTou();
    assert.deepEqual(afterResumption.results.a_august,
      {status: "STOPPED", releaseId: null, matchType: "EXACT_COMBINATION"});
    assert.deepEqual(afterResumption.results.a_october,
      {status: "RESOLVED", releaseId: octoberV4Release, matchType: "EXACT_COMBINATION"});
    const newExceptionPreview = JSON.parse(sql(container,
      `SELECT public.catalog_tou_v4_current_delete_preview('${octoberV4Release}')`));
    assert.equal(newExceptionPreview.blocked, false);
    assert.equal(JSON.parse(sql(container,
      `SELECT public.catalog_delete_tou_v4_current_exact('${octoberV4Release}',
        '${newExceptionPreview.fingerprint}','${actor}')`)).status, "DELETED");
    const afterNewExceptionDelete = readCommittedTou();
    assert.deepEqual(afterNewExceptionDelete.results.a_august,
      {status: "STOPPED", releaseId: null, matchType: "EXACT_COMBINATION"});
    assert.deepEqual(afterNewExceptionDelete.results.a_october,
      {status: "RESOLVED", releaseId: sharedV3Release, matchType: "AREA_DEFAULT"});
    assert.equal(sql(container, `SELECT count(*) FROM public.tou_v4_boundary
      WHERE target_release_id='${julyV4Release}' AND boundary_reason='STOPPED'`), "1");
    const committedPreview = JSON.parse(sql(container,
      `SELECT public.catalog_tou_v4_current_delete_preview('${julyV4Release}')`));
    assert.equal(committedPreview.blocked, false);
    assert.equal(JSON.parse(sql(container,
      `SELECT public.catalog_delete_tou_v4_current_exact('${julyV4Release}',
        '${committedPreview.fingerprint}','${actor}')`)).status, "DELETED");
    assert.equal(sql(container, `SELECT count(*) FROM public.tou_v4_boundary
      WHERE target_release_id='${julyV4Release}' AND boundary_reason='STOPPED'`), "0");
    assert.equal(sql(container, `SELECT count(*) FROM public.tou_v4_boundary
      WHERE target_release_id='${julyV4Release}' AND boundary_reason='DELETED'`), "1");
    const afterDelete = readCommittedTou();
    assert.notEqual(afterDelete.packageId, beforeDelete.packageId);
    assert.ok(afterDelete.revision > beforeDelete.revision);
    assert.ok(afterDelete.v4BoundaryCount > beforeDelete.v4BoundaryCount);
    assert.deepEqual(afterDelete.results, {
      a_july: {status: "RESOLVED", releaseId: sharedV3Release, matchType: "AREA_DEFAULT"},
      a_august: {status: "RESOLVED", releaseId: sharedV3Release, matchType: "AREA_DEFAULT"},
      a_october: {status: "RESOLVED", releaseId: sharedV3Release, matchType: "AREA_DEFAULT"},
      b_july: {status: "RESOLVED", releaseId: sharedV3Release, matchType: "AREA_DEFAULT"},
      b_october: {status: "RESOLVED", releaseId: sharedV3Release, matchType: "AREA_DEFAULT"},
      a_other: {status: "RESOLVED", releaseId: sharedV3Release, matchType: "AREA_DEFAULT"},
    });
    sql(container, readFileSync(new URL("000032_country_catalog_scope.up.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "32");
    assert.equal(sql(container, `SELECT country_code FROM public.catalog_price_area_country
      WHERE price_area_object_id='${preUpgradeAreaObject}'`), "CN");
    sql(container, readFileSync(new URL("000032_country_catalog_scope.down.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "31");
    sql(container, readFileSync(new URL("000032_country_catalog_scope.up.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "32");
    const vnRootObject = randomUUID();
    const vnRootRelease = randomUUID();
    const hanoiObject = randomUUID();
    const hanoiRelease = randomUUID();
    const vnAreaObject = randomUUID();
    const vnAreaRelease = randomUUID();
    const vnBindingObject = randomUUID();
    const vnBindingRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${vnRootObject}','ADMIN_REGION','GLOBAL',now(),'${actor}'),
             ('${hanoiObject}','ADMIN_REGION','GLOBAL',now(),'${actor}'),
             ('${vnAreaObject}','PRICE_AREA','GLOBAL',now(),'${actor}'),
             ('${vnBindingObject}','REGION_PRICE_AREA_BINDING','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${vnRootRelease}','${vnRootObject}',1,'DRAFT','2025-01-01T00:00:00Z',now(),'${actor}','1.0.0'),
             ('${hanoiRelease}','${hanoiObject}',1,'DRAFT','2025-01-01T00:00:00Z',now(),'${actor}','1.0.0'),
             ('${vnAreaRelease}','${vnAreaObject}',1,'DRAFT','2025-01-01T00:00:00Z',now(),'${actor}','1.0.0'),
             ('${vnBindingRelease}','${vnBindingObject}',1,'DRAFT','2025-01-01T00:00:00Z',now(),'${actor}','2.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${vnRootRelease}','MANUAL','country-test-root'),
             (gen_random_uuid(),'${hanoiRelease}','MANUAL','country-test-hanoi'),
             (gen_random_uuid(),'${vnAreaRelease}','MANUAL','country-test-area'),
             (gen_random_uuid(),'${vnBindingRelease}','MANUAL','country-test-binding');
      INSERT INTO public.admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active)
      VALUES ('${vnRootRelease}','VN','越南','COUNTRY',NULL,true),
             ('${hanoiRelease}','VN_HN','河内市','PROVINCE','${vnRootRelease}',true);
      INSERT INTO public.price_area(release_id,price_area_code,display_name)
      VALUES ('${vnAreaRelease}','VN_HANOI','河内供电区域');
      INSERT INTO public.region_price_area_binding_v2
        (release_id,region_object_id,price_area_object_id,coverage_type,is_default)
      VALUES ('${vnBindingRelease}','${hanoiObject}','${vnAreaObject}','PROVINCE_DEFAULT',true);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id IN ('${vnRootRelease}','${hanoiRelease}');`);
    const foreignRootRollback = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      readFileSync(new URL("000032_country_catalog_scope.down.sql",
        `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"), true);
    assert.notEqual(foreignRootRollback.status, 0);
    assert.match(foreignRootRollback.stderr, /COUNTRY_SCOPE_ROLLBACK_REQUIRES_EMPTY_FOREIGN_DATA/);
    sql(container, `UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${vnAreaRelease}';
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${vnBindingRelease}';`);
    assert.equal(sql(container, `SELECT country_code FROM public.catalog_price_area_country
      WHERE price_area_object_id='${vnAreaObject}'`), "VN");
    const cnRootObject = randomUUID();
    const cnRootRelease = randomUUID();
    const movedHanoiRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${cnRootObject}','ADMIN_REGION','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${cnRootRelease}','${cnRootObject}',1,'DRAFT','2025-01-01T00:00:00Z',now(),'${actor}','1.0.0'),
             ('${movedHanoiRelease}','${hanoiObject}',2,'DRAFT','2025-01-01T00:00:00Z',now(),'${actor}','1.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${cnRootRelease}','MANUAL','country-test-cn-root'),
             (gen_random_uuid(),'${movedHanoiRelease}','MANUAL','country-test-region-move');
      INSERT INTO public.admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active)
      VALUES ('${cnRootRelease}','CN','中国','COUNTRY',NULL,true),
             ('${movedHanoiRelease}','VN_HN','河内市','PROVINCE','${cnRootRelease}',true);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${cnRootRelease}';`);
    const movePublish = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
       WHERE release_id='${movedHanoiRelease}';`, true);
    assert.notEqual(movePublish.status, 0);
    assert.match(movePublish.stderr, /COUNTRY_SCOPE_CONFLICT/);
    assert.equal(sql(container, `SELECT status FROM public.catalog_release WHERE release_id='${movedHanoiRelease}'`), "DRAFT");
    const foreignRollback = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      readFileSync(new URL("000032_country_catalog_scope.down.sql",
        `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"), true);
    assert.notEqual(foreignRollback.status, 0);
    assert.match(foreignRollback.stderr, /COUNTRY_SCOPE_ROLLBACK_REQUIRES_EMPTY_FOREIGN_DATA/);
    const crossObject = randomUUID();
    const crossRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${crossObject}','REGION_PRICE_AREA_BINDING','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${crossRelease}','${crossObject}',1,'DRAFT','2025-01-01T00:00:00Z',now(),'${actor}','2.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${crossRelease}','MANUAL','country-test-cross');
      INSERT INTO public.region_price_area_binding_v2
        (release_id,region_object_id,price_area_object_id,coverage_type,is_default)
      VALUES ('${crossRelease}','${hanoiObject}','${preUpgradeAreaObject}','COMBINATION',false);`);
    const crossPublish = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
       WHERE release_id='${crossRelease}';`, true);
    assert.notEqual(crossPublish.status, 0);
    assert.match(crossPublish.stderr, /COUNTRY_SCOPE_CONFLICT/);
    assert.equal(sql(container, `SELECT status FROM public.catalog_release WHERE release_id='${crossRelease}'`), "DRAFT");
    const wrongTouObject = randomUUID();
    const wrongTouRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${wrongTouObject}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${wrongTouRelease}','${wrongTouObject}',1,'DRAFT','2025-06-30T16:00:00Z',now(),'${actor}','3.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${wrongTouRelease}','MANUAL','country-test-wrong-tou');
      INSERT INTO public.tou_plan_v3
        (release_id,price_area_object_id,price_area_release_id,display_name,applicable_cities,applicable_user_categories,applicable_user_types)
      VALUES ('${wrongTouRelease}','${vnAreaObject}','${vnAreaRelease}','Wrong CN TOU',ARRAY[]::text[],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO public.tou_period_v3
        (release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${wrongTouRelease}',7,'ALL_DAYS',0,1440,'FLAT',1);`);
    const wrongTouPublish = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
       WHERE release_id='${wrongTouRelease}';`, true);
    assert.notEqual(wrongTouPublish.status, 0);
    assert.match(wrongTouPublish.stderr, /COUNTRY_SCOPE_CONFLICT/);
    sql(container, readFileSync(new URL("000033_country_time_zone_tou.up.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "33");
    assert.equal(sql(container, `SELECT country.default_time_zone
      FROM public.catalog_price_area_country area
      JOIN public.catalog_country_time_zone country USING(country_code)
      WHERE area.price_area_object_id='${vnAreaObject}'`), "Asia/Ho_Chi_Minh");
    sql(container, `INSERT INTO public.catalog_country_time_zone(country_code,default_time_zone)
      VALUES ('ZZ','Etc/UTC');`);
    assert.equal(sql(container, `SELECT default_time_zone FROM public.catalog_country_time_zone
      WHERE country_code='ZZ'`), "Etc/UTC");
    const countryZoneRollback = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      readFileSync(new URL("000033_country_time_zone_tou.down.sql",
        `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"), true);
    assert.notEqual(countryZoneRollback.status, 0);
    assert.match(countryZoneRollback.stderr, /COUNTRY_TIME_ZONE_ROLLBACK_REQUIRES_SEED_ONLY/);
    const crossTouMapping = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `INSERT INTO public.tou_price_area_source(target_price_area_object_id,source_price_area_object_id)
       VALUES ('${vnAreaObject}','${preUpgradeAreaObject}');`, true);
    assert.notEqual(crossTouMapping.status, 0);
    assert.match(crossTouMapping.stderr, /COUNTRY_SCOPE_CONFLICT/);
    sql(container, `UPDATE public.catalog_release
      SET valid_from='2025-07-01 00:00:00+07'
      WHERE release_id='${wrongTouRelease}';
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${wrongTouRelease}';`);
    assert.equal(sql(container, `SELECT status FROM public.catalog_release
      WHERE release_id='${wrongTouRelease}'`), "PUBLISHED");
    const cnPartialObject = randomUUID();
    const cnPartialRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${cnPartialObject}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,schema_version)
      VALUES ('${cnPartialRelease}','${cnPartialObject}',1,'DRAFT','2030-01-01 00:00:00+08',
              '2030-01-15 00:00:00+08',now(),'${actor}','3.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${cnPartialRelease}','MANUAL','country-test-cn-partial');
      INSERT INTO public.tou_plan_v3
        (release_id,price_area_object_id,price_area_release_id,display_name,applicable_cities,applicable_user_categories,applicable_user_types)
      VALUES ('${cnPartialRelease}','${preUpgradeAreaObject}','${preUpgradeAreaRelease}',
              'CN partial validity',ARRAY[]::text[],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO public.tou_period_v3
        (release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${cnPartialRelease}',1,'ALL_DAYS',0,1440,'FLAT',1);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${cnPartialRelease}';`);
    assert.equal(sql(container, `SELECT status FROM public.catalog_release
      WHERE release_id='${cnPartialRelease}'`), "PUBLISHED");
    const unrelatedRegionObject = randomUUID();
    const unrelatedRegionRelease = randomUUID();
    sql(container, `UPDATE public.catalog_release SET status='INACTIVE'
      WHERE release_id='${hanoiRelease}';
      INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${unrelatedRegionObject}','ADMIN_REGION','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${unrelatedRegionRelease}','${unrelatedRegionObject}',1,'DRAFT','2025-01-01T00:00:00Z',now(),'${actor}','1.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${unrelatedRegionRelease}','MANUAL','unrelated-cn-region');
      INSERT INTO public.admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active)
      VALUES ('${unrelatedRegionRelease}','CN_UNRELATED','unrelated','PROVINCE','${cnRootRelease}',true);`);
    sql(container, `UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${unrelatedRegionRelease}';`);
    assert.equal(sql(container, `SELECT status FROM public.catalog_release
      WHERE release_id='${unrelatedRegionRelease}'`), "PUBLISHED");
    sql(container, readFileSync(new URL("000034_country_time_zone_admin.up.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "34");
    sql(container, "DELETE FROM public.catalog_country_time_zone WHERE country_code='ZZ';");
    const zzRootObject = randomUUID();
    const zzRootRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${zzRootObject}','ADMIN_REGION','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${zzRootRelease}','${zzRootObject}',1,'DRAFT','2026-06-01T00:00:00Z',now(),'${actor}','2.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${zzRootRelease}','MANUAL','country-test-new-zone');
      INSERT INTO public.admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active,time_zone)
      VALUES ('${zzRootRelease}','ZZ','Synthetic country','COUNTRY',NULL,true,'Etc/UTC');
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${zzRootRelease}';`);
    assert.equal(sql(container, "SELECT default_time_zone FROM public.catalog_country_time_zone WHERE country_code='ZZ'"), "Etc/UTC");
    const oemCountryObject = randomUUID();
    const oemCountryRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,owner_oem_id,created_at,created_by)
      VALUES ('${oemCountryObject}','ADMIN_REGION','OEM','${actor}',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${oemCountryRelease}','${oemCountryObject}',1,'DRAFT','2026-06-01T00:00:00Z',now(),'${actor}','2.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${oemCountryRelease}','MANUAL','country-test-oem-zone');
      INSERT INTO public.admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active,time_zone)
      VALUES ('${oemCountryRelease}','ZZ','Synthetic OEM country','COUNTRY',NULL,true,'Asia/Ho_Chi_Minh');`);
    const oemCountryPublish = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
       WHERE release_id='${oemCountryRelease}';`, true);
    assert.notEqual(oemCountryPublish.status, 0);
    assert.match(oemCountryPublish.stderr, /COUNTRY_SCOPE_INVALID/);
    assert.equal(sql(container, "SELECT default_time_zone FROM public.catalog_country_time_zone WHERE country_code='ZZ'"), "Etc/UTC");
    const vnTimeZoneChangeRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${vnTimeZoneChangeRelease}','${vnRootObject}',2,'DRAFT','2026-06-01T00:00:00Z',now(),'${actor}','2.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${vnTimeZoneChangeRelease}','MANUAL','country-test-wrong-zone');
      INSERT INTO public.admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active,time_zone)
      VALUES ('${vnTimeZoneChangeRelease}','VN','越南','COUNTRY',NULL,true,'Etc/UTC');`);
    const zoneChange = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
       WHERE release_id='${vnTimeZoneChangeRelease}';`, true);
    assert.notEqual(zoneChange.status, 0);
    assert.match(zoneChange.stderr, /COUNTRY_TIME_ZONE_IN_USE/);
    assert.equal(sql(container, "SELECT default_time_zone FROM public.catalog_country_time_zone WHERE country_code='VN'"), "Asia/Ho_Chi_Minh");
    const beforeRetailFormalRevision = Number(sql(container,
      "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true"));
    sql(container, readFileSync(new URL("000035_retail_tou_tariff.up.sql",
      `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"));
    assert.equal(sql(container, "SELECT count(*) FROM public.schema_migration"), "35");
    assert.equal(sql(container, `SELECT has_function_privilege('yhcpower_runtime',
      'public.catalog_retail_tou_delete_preview(uuid)','EXECUTE')`), "f");
    assert.equal(sql(container, `SELECT has_function_privilege('yhcpower_runtime',
      'public.catalog_delete_retail_tou_exact(uuid,text,uuid)','EXECUTE')`), "f");
    assert.equal(sql(container, `SELECT has_function_privilege('yhcpower_app',
      'public.catalog_retail_tou_delete_preview(uuid)','EXECUTE')`), "t");
    assert.equal(sql(container, `SELECT has_function_privilege('yhcpower_app',
      'public.catalog_delete_retail_tou_exact(uuid,text,uuid)','EXECUTE')`), "t");
    const ordinaryRetailPreview = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `SET ROLE yhcpower_runtime; SELECT public.catalog_retail_tou_delete_preview('${randomUUID()}');`, true);
    assert.notEqual(ordinaryRetailPreview.status, 0);
    assert.match(ordinaryRetailPreview.stderr, /permission denied for function catalog_retail_tou_delete_preview/);
    const ordinaryRetailDelete = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `SET ROLE yhcpower_runtime; SELECT public.catalog_delete_retail_tou_exact('${randomUUID()}','${"0".repeat(32)}','${actor}');`, true);
    assert.notEqual(ordinaryRetailDelete.status, 0);
    assert.match(ordinaryRetailDelete.stderr, /permission denied for function catalog_delete_retail_tou_exact/);
    const timezoneRace = spawnSync("python", [join(repositoryRoot, "tests/integration/catalog_country_timezone_race.py")], {
      encoding: "utf8",
      env: { ...process.env,
        CATALOG_TEST_DSN: `postgresql://postgres:${password}@127.0.0.1:${hostPort}/catalog_test`,
        ACTOR_ID: actor },
    });
    assert.equal(timezoneRace.status, 0, `${timezoneRace.stdout}\n${timezoneRace.stderr}`);
    const retailObject = randomUUID();
    const retailRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${retailObject}','RETAIL_TOU_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,schema_version)
      VALUES ('${retailRelease}','${retailObject}',1,'DRAFT',
              '2025-07-01 00:00:00+07','2025-08-01 00:00:00+07',now(),'${actor}','1.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${retailRelease}','OFFICIAL_PUBLICATION','https://moit.gov.vn/upload/2005517/fck/files/QD1279-QD-BCT_7917a.pdf');
      INSERT INTO public.retail_tou_tariff(release_id,country_code,price_area_object_id,price_area_release_id,
        billing_period,use_purpose,voltage_band,voltage_band_label,currency,energy_unit,tax_included)
      VALUES ('${retailRelease}','VN','${vnAreaObject}','${vnAreaRelease}',
              '2025-07','PRODUCTION','LT_6_KV','不足 6 kV','VND','VND/kWh',false);
      INSERT INTO public.retail_tou_rate(release_id,tier_code,energy_price)
      VALUES ('${retailRelease}','PEAK',3640),('${retailRelease}','FLAT',1987),('${retailRelease}','VALLEY',1300);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${retailRelease}';`);
    assert.equal(sql(container, `SELECT count(*) FROM public.retail_tou_rate WHERE release_id='${retailRelease}'`), "3");
    assert.ok(JSON.parse(sql(container, `SET ROLE yhcpower_app;
      SELECT public.catalog_retail_tou_delete_preview('${retailRelease}')::text`)).fingerprint);
    assert.ok(Number(sql(container,
      "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true")) > beforeRetailFormalRevision);
    const oemRetailObject = randomUUID();
    const oemRetailRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,owner_oem_id,created_at,created_by)
      VALUES ('${oemRetailObject}','RETAIL_TOU_TARIFF','OEM','${actor}',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,schema_version)
      VALUES ('${oemRetailRelease}','${oemRetailObject}',1,'DRAFT',
              '2025-07-01 00:00:00+07','2025-08-01 00:00:00+07',now(),'${actor}','1.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${oemRetailRelease}','OFFICIAL_PUBLICATION','scope-test');
      INSERT INTO public.retail_tou_tariff(release_id,country_code,price_area_object_id,price_area_release_id,
        billing_period,use_purpose,voltage_band,voltage_band_label,currency,energy_unit,tax_included)
      VALUES ('${oemRetailRelease}','VN','${vnAreaObject}','${vnAreaRelease}',
              '2025-07','PRODUCTION','OEM_TEST','OEM test','VND','VND/kWh',false);
      INSERT INTO public.retail_tou_rate(release_id,tier_code,energy_price)
      VALUES ('${oemRetailRelease}','FLAT',1);`);
    const oemRetailPublish = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
       WHERE release_id='${oemRetailRelease}';`, true);
    assert.notEqual(oemRetailPublish.status, 0);
    assert.match(oemRetailPublish.stderr, /RETAIL_TOU_SCHEMA_INVALID/);
    const preciseRetailObject = randomUUID();
    const preciseRetailRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${preciseRetailObject}','RETAIL_TOU_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,schema_version)
      VALUES ('${preciseRetailRelease}','${preciseRetailObject}',1,'DRAFT',
              '2025-07-01 00:00:00+07','2025-08-01 00:00:00+07',now(),'${actor}','1.0.0');
      INSERT INTO public.retail_tou_tariff(release_id,country_code,price_area_object_id,price_area_release_id,
        billing_period,use_purpose,voltage_band,voltage_band_label,currency,energy_unit,tax_included)
      VALUES ('${preciseRetailRelease}','VN','${vnAreaObject}','${vnAreaRelease}',
              '2025-07','PRODUCTION','LT_6_KV','不足 6 kV','VND','VND/kWh',false);
      INSERT INTO public.retail_tou_rate(release_id,tier_code,energy_price)
      VALUES ('${preciseRetailRelease}','FLAT',1.2345678);`);
    assert.equal(sql(container, `SELECT energy_price::text FROM public.retail_tou_rate
      WHERE release_id='${preciseRetailRelease}' AND tier_code='FLAT'`), "1.2345678");
    for (const [voltageBand, voltageBandLabel, peak, flat, valley] of [
      ["GE_110_KV", "110 kV 及以上", 3266, 1811, 1146],
      ["GE_22_LT_110_KV", "22 kV 至不足 110 kV", 3398, 1833, 1190],
      ["GE_6_LT_22_KV", "6 kV 至不足 22 kV", 3508, 1899, 1234],
    ]) {
      const objectId = randomUUID();
      const releaseId = randomUUID();
      sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${objectId}','RETAIL_TOU_TARIFF','GLOBAL',now(),'${actor}');
        INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,schema_version)
        VALUES ('${releaseId}','${objectId}',1,'DRAFT',
                '2025-07-01 00:00:00+07','2025-08-01 00:00:00+07',now(),'${actor}','1.0.0');
        INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES (gen_random_uuid(),'${releaseId}','OFFICIAL_PUBLICATION','https://moit.gov.vn/upload/2005517/fck/files/QD1279-QD-BCT_7917a.pdf');
        INSERT INTO public.retail_tou_tariff(release_id,country_code,price_area_object_id,price_area_release_id,
          billing_period,use_purpose,voltage_band,voltage_band_label,currency,energy_unit,tax_included)
        VALUES ('${releaseId}','VN','${vnAreaObject}','${vnAreaRelease}',
                '2025-07','PRODUCTION','${voltageBand}','${voltageBandLabel}','VND','VND/kWh',false);
        INSERT INTO public.retail_tou_rate(release_id,tier_code,energy_price)
        VALUES ('${releaseId}','PEAK',${peak}),('${releaseId}','FLAT',${flat}),('${releaseId}','VALLEY',${valley});
        UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${releaseId}';`);
    }
    const countryDistributionCode = `import asyncio,json,os,tempfile
from pathlib import Path
from decimal import Decimal
import asyncpg
from jsonschema import Draft202012Validator,FormatChecker
from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService
from yhcpower_platform.catalog_distribution.artifacts import ArtifactStore
from yhcpower_platform.catalog_distribution.snapshot import read_formal_snapshot
async def main():
    dsn=os.environ['CATALOG_TEST_DSN']
    service=CatalogService(PostgresCatalogRepository(dsn))
    request=CatalogDraftRequest.model_validate({
        'categoryCode':'ADMIN_REGION','objectId':None,'scopeType':'GLOBAL','ownerOemId':None,
        'validFrom':'2026-06-01T00:00:00Z','validTo':None,
        'sourceRefs':[{'sourceId':os.environ['SOURCE_ID'],'sourceTypeCode':'SYNTHETIC_SOURCE','locator':'synthetic://third-country'}],
        'data':{'regionCode':'XY','displayName':'Synthetic third country','level':'COUNTRY',
                'parentRegionReleaseId':None,'active':True,'timeZone':'Etc/UTC'}})
    draft=await service.create_draft('geo-grid',request,os.environ['ACTOR_ID'],schema_version='2.0.0')
    published=await service.publish('geo-grid',draft['release']['releaseId'],os.environ['ACTOR_ID'])
    assert published['data']['timeZone']=='Etc/UTC'
    legacy_region=CatalogDraftRequest.model_validate({
        'categoryCode':'ADMIN_REGION','objectId':None,'scopeType':'GLOBAL','ownerOemId':None,
        'validFrom':'2026-06-01T00:00:00Z','validTo':None,
        'sourceRefs':[{'sourceId':os.environ['SOURCE_ID'],'sourceTypeCode':'SYNTHETIC_SOURCE','locator':'synthetic://v1-province-after-zone-migration'}],
        'data':{'regionCode':'XY_P','displayName':'Synthetic v1 province','level':'PROVINCE',
                'parentRegionReleaseId':published['release']['releaseId'],'active':True}})
    legacy_draft=await service.create_draft('geo-grid',legacy_region,os.environ['ACTOR_ID'])
    legacy_published=await service.publish('geo-grid',legacy_draft['release']['releaseId'],os.environ['ACTOR_ID'])
    assert legacy_published['data']['regionCode']=='XY_P'
    connection=await asyncpg.connect(dsn)
    try:
        formal=await read_formal_snapshot(connection)
    finally:
        await connection.close()
    with tempfile.TemporaryDirectory(prefix='yhcpower-v3-country-') as directory:
        store=ArtifactStore(Path(directory))
        manifest=store.publish(formal,current_revision=lambda:formal['revision'])
        assert manifest['contractVersion']=='3.0.0',manifest
        schema=json.loads(Path(os.environ['CATALOG_V3_SCHEMA']).read_text(encoding='utf-8'))
        validator=Draft202012Validator(schema,format_checker=FormatChecker())
        validator.validate(manifest)
        chunks={entry['catalogType']:json.loads(store.chunk(manifest['packageId'],entry['chunkId'])) for entry in manifest['chunks']}
        for chunk in chunks.values(): validator.validate(chunk)
        zones={entry['countryCode']:entry['timeZone'] for entry in chunks['geo-grid']['countryTimeZones']}
        assert zones['CN']=='Asia/Shanghai' and zones['VN']=='Asia/Ho_Chi_Minh'
        assert zones['ZZ']=='Asia/Ho_Chi_Minh' and zones['XY']=='Etc/UTC',zones
        assert len(chunks)==4 and len(chunks['retail-tou-tariffs']['records'])==4
        retail_by_band={record['data']['voltageBand']:{item['tierCode']:Decimal(item['energyPrice']) for item in record['data']['rates']}
                        for record in chunks['retail-tou-tariffs']['records']}
        assert retail_by_band['LT_6_KV']=={'PEAK':Decimal('3640'),'FLAT':Decimal('1987'),'VALLEY':Decimal('1300')}
        assert retail_by_band['GE_110_KV']=={'PEAK':Decimal('3266'),'FLAT':Decimal('1811'),'VALLEY':Decimal('1146')}
        assert any(record['release']['releaseId']==published['release']['releaseId']
                   and record['data']['timeZone']=='Etc/UTC' for record in chunks['geo-grid']['records'])
        print(json.dumps({'contractVersion':manifest['contractVersion'],'countries':sorted(zones)}))
asyncio.run(main())`;
    const countryDistribution = spawnSync("python", ["-c", countryDistributionCode], {
      encoding: "utf8", env: { ...process.env,
        PYTHONPATH: join(repositoryRoot, "services/platform-api/src"),
        CATALOG_TEST_DSN: `postgresql://postgres:${password}@127.0.0.1:${hostPort}/catalog_test`,
        CATALOG_V3_SCHEMA: join(repositoryRoot, "contracts/catalog/data-distribution/v3/schema.json"),
        SOURCE_ID: randomUUID(), ACTOR_ID: actor,
      },
    });
    assert.equal(countryDistribution.status, 0,
      `${countryDistribution.stdout}\n${countryDistribution.stderr}`);
    assert.deepEqual(JSON.parse(countryDistribution.stdout.trim()).countries, ["CN", "VN", "XY", "ZZ"]);
    const oldTouObject = randomUUID();
    const oldTouRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${oldTouObject}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,schema_version)
      VALUES ('${oldTouRelease}','${oldTouObject}',1,'DRAFT',
              '2032-01-01 00:00:00+08','2032-02-01 00:00:00+08',now(),'${actor}','3.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${oldTouRelease}','MANUAL','post-35-tou-delete');
      INSERT INTO public.tou_plan_v3
        (release_id,price_area_object_id,price_area_release_id,display_name,applicable_cities,
         applicable_user_categories,applicable_user_types)
      VALUES ('${oldTouRelease}','${preUpgradeAreaObject}','${preUpgradeAreaRelease}',
              'Post-35 TOU delete',ARRAY[]::text[],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO public.tou_period_v3
        (release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
      VALUES ('${oldTouRelease}',1,'ALL_DAYS',0,1440,'FLAT',1);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${oldTouRelease}';`);
    const oldTouPreview = JSON.parse(sql(container,
      `SELECT public.catalog_tou_current_delete_preview('${oldTouRelease}')::text`));
    assert.equal(oldTouPreview.blocked, false);
    assert.equal(JSON.parse(sql(container,
      `SELECT public.catalog_delete_tou_current_exact('${oldTouRelease}','${oldTouPreview.fingerprint}','${actor}')::text`)).status, "DELETED");
    const geoDeleteObject = randomUUID();
    const geoDeleteRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${geoDeleteObject}','REGION_PRICE_AREA_BINDING','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${geoDeleteRelease}','${geoDeleteObject}',1,'DRAFT','2025-01-01T00:00:00Z',now(),'${actor}','2.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${geoDeleteRelease}','MANUAL','post-35-geo-delete');
      INSERT INTO public.region_price_area_binding_v2
        (release_id,region_object_id,price_area_object_id,coverage_type,is_default)
      VALUES ('${geoDeleteRelease}','${unrelatedRegionObject}','${preUpgradeAreaObject}','COMBINATION',false);
      UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
      WHERE release_id='${geoDeleteRelease}';`);
    const oldGeoPreview = JSON.parse(sql(container,
      `SELECT public.catalog_geo_binding_delete_preview('${geoDeleteRelease}')::text`));
    assert.equal(oldGeoPreview.blocked, false);
    assert.equal(JSON.parse(sql(container,
      `SELECT public.catalog_delete_geo_binding_exact('${geoDeleteRelease}','${oldGeoPreview.fingerprint}','${actor}')::text`)).status, "DELETED");
    const reviewBatch = randomUUID();
    const reviewCandidate = randomUUID();
    const reviewPublication = randomUUID();
    sql(container, `INSERT INTO public.catalog_import_batch
      (batch_id,source_manifest_sha256,importer_version,request_digest,status,summary_json,
       created_at,created_by,applied_at,applied_by)
      VALUES ('${reviewBatch}','${"a".repeat(64)}','post-35-review-test','${"b".repeat(64)}',
              'APPLIED','{}'::jsonb,now(),'${actor}',now(),'${actor}');
      INSERT INTO public.catalog_import_candidate
      (candidate_id,batch_id,target_catalog_type,target_category_code,source_asset_id,
       source_locator,source_version,source_sha256,source_record_key,classification,
       raw_payload,blocker_codes,issues_json,created_at,created_by)
      VALUES ('${reviewCandidate}','${reviewBatch}','proxy-tariffs','RETAIL_TOU_TARIFF',
              'synthetic-review','synthetic://retail-review','1','${"c".repeat(64)}',
              'retail-review','VERIFIED_PUBLISHABLE','{}'::jsonb,'[]'::jsonb,'[]'::jsonb,
              now(),'${actor}');
      INSERT INTO public.catalog_review_publication
      (publication_id,candidate_id,candidate_revision,source_sha256,target_catalog_type,
       status,release_count,validation_sha256,published_at,published_by)
      VALUES ('${reviewPublication}','${reviewCandidate}',1,'${"c".repeat(64)}',
              'proxy-tariffs','PUBLISHED',1,'${"d".repeat(64)}',now(),'${actor}');
      INSERT INTO public.catalog_review_publication_release(publication_id,release_id,release_order)
      VALUES ('${reviewPublication}','${retailRelease}',1);
      INSERT INTO public.catalog_review_publication_candidate
      (publication_id,candidate_id,candidate_revision,source_sha256,release_id,publication_order,used_draft)
      VALUES ('${reviewPublication}','${reviewCandidate}',1,'${"c".repeat(64)}',
              '${retailRelease}',1,false);`);
    const directRetailDelete = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `DELETE FROM public.catalog_release WHERE release_id='${retailRelease}';`, true);
    assert.notEqual(directRetailDelete.status, 0);
    assert.match(directRetailDelete.stderr, /PUBLISHED_RELEASE_IMMUTABLE/);
    const retailPreview = JSON.parse(sql(container,
      `SET ROLE yhcpower_app;
       SELECT public.catalog_retail_tou_delete_preview('${retailRelease}')::text`));
    assert.equal(retailPreview.rateCount, 3);
    assert.equal(retailPreview.references.reviewRelease, 1);
    assert.equal(retailPreview.references.reviewCandidate, 1);
    const staleRetailDelete = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `SELECT public.catalog_delete_retail_tou_exact('${retailRelease}','${"0".repeat(32)}','${actor}');`, true);
    assert.notEqual(staleRetailDelete.status, 0);
    assert.match(staleRetailDelete.stderr, /CATALOG_DELETE_SELECTION_CHANGED/);
    const retailDeleted = JSON.parse(sql(container,
      `SET ROLE yhcpower_app;
       SELECT public.catalog_delete_retail_tou_exact('${retailRelease}','${retailPreview.fingerprint}','${actor}')::text`));
    assert.equal(retailDeleted.status, "DELETED");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_retail_tou_delete_audit
      WHERE deletion_id='${retailDeleted.deletionId}' AND target_release_id='${retailRelease}'
        AND target_object_id='${retailObject}' AND selection_fingerprint='${retailPreview.fingerprint}'
        AND deleted_by='${actor}'`), "1");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_review_publication_release
      WHERE release_id='${retailRelease}'`), "0");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_review_publication_candidate
      WHERE release_id='${retailRelease}'`), "0");
    assert.equal(sql(container, `SET ROLE yhcpower_app;
      SELECT public.catalog_retail_tou_delete_preview('${retailRelease}') IS NULL`), "t");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_release WHERE release_id='${retailRelease}'`), "0");
    assert.equal(sql(container, `SELECT count(*) FROM public.retail_tou_tariff WHERE release_id='${retailRelease}'`), "0");
    assert.equal(sql(container, `SELECT count(*) FROM public.retail_tou_rate WHERE release_id='${retailRelease}'`), "0");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_release_source WHERE release_id='${retailRelease}'`), "0");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_release release
      JOIN public.retail_tou_tariff price USING(release_id)
      WHERE release.status='PUBLISHED' AND price.price_area_object_id='${vnAreaObject}'
        AND price.billing_period='2025-07' AND price.use_purpose='PRODUCTION'
        AND price.voltage_band='LT_6_KV'`), "0");
    const v2CountryRollback = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      readFileSync(new URL("000034_country_time_zone_admin.down.sql",
        `file:///${migrationDirectory.replaceAll("\\", "/")}/`), "utf8"), true);
    assert.notEqual(v2CountryRollback.status, 0);
    assert.match(v2CountryRollback.stderr, /COUNTRY_TIME_ZONE_ADMIN_ROLLBACK_REQUIRES_NO_V2_RECORDS/);
    const wrongCountryRetail = randomUUID();
    const wrongCountryRelease = randomUUID();
    sql(container, `INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
      VALUES ('${wrongCountryRetail}','RETAIL_TOU_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,schema_version)
      VALUES ('${wrongCountryRelease}','${wrongCountryRetail}',1,'DRAFT',
              '2025-07-01 00:00:00+07','2025-08-01 00:00:00+07',now(),'${actor}','1.0.0');
      INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES (gen_random_uuid(),'${wrongCountryRelease}','OFFICIAL_PUBLICATION','country-scope-test');
      INSERT INTO public.retail_tou_tariff(release_id,country_code,price_area_object_id,price_area_release_id,
        billing_period,use_purpose,voltage_band,voltage_band_label,currency,energy_unit,tax_included)
      VALUES ('${wrongCountryRelease}','VN','${preUpgradeAreaObject}','${preUpgradeAreaRelease}',
              '2025-07','PRODUCTION','LT_6_KV','不足 6 kV','VND','VND/kWh',false);
      INSERT INTO public.retail_tou_rate(release_id,tier_code,energy_price)
      VALUES ('${wrongCountryRelease}','PEAK',3640),('${wrongCountryRelease}','FLAT',1987),('${wrongCountryRelease}','VALLEY',1300);`);
    const wrongCountryPublish = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
      `UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
       WHERE release_id='${wrongCountryRelease}';`, true);
    assert.notEqual(wrongCountryPublish.status, 0);
    assert.match(wrongCountryPublish.stderr, /RETAIL_TOU_COUNTRY_SCOPE_CONFLICT/);
  } finally {
    docker(["rm", "--force", "--volumes", container], undefined, true);
  }
});
