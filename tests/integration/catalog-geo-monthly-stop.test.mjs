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

function sql(container, statement) {
  return docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test",
    "-v", "ON_ERROR_STOP=1", "-qAt"], statement).stdout.trim();
}

function migration(container, number) {
  const name = readdirSync(migrations).find((item) => item.startsWith(String(number).padStart(6, "0") + "_") && item.endsWith(".up.sql"));
  assert.ok(name, `migration ${number} is missing`);
  sql(container, readFileSync(new URL(name, `file:///${migrations.replaceAll("\\", "/")}/`), "utf8"));
  if (number === 10) sql(container, "ALTER TABLE public.catalog_ui_generation OWNER TO yhcpower_app;");
}

test("GEO monthly stop keeps prior month, blocks fallback, and preserves other price areas", async () => {
  const container = `yhcpower-geo-month-stop-${randomUUID()}`;
  try {
    const password = randomBytes(18).toString("hex");
    docker(["run", "--detach", "--name", container, "--tmpfs", "/var/lib/postgresql/data",
      "--publish", "127.0.0.1::5432", "-e", `POSTGRES_PASSWORD=${password}`,
      "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test",
        "-v", "ON_ERROR_STOP=1", "-qAt"], "SELECT 1", true).status === 0) { ready = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.ok(ready);
    sql(container, "CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;");
    for (let number = 1; number <= 16; number += 1) migration(container, number);
    sql(container, `DO $$ DECLARE item record; BEGIN
      FOR item IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
        EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',item.tablename);
      END LOOP; END $$;`);
    for (let number = 17; number <= 40; number += 1) migration(container, number);
    assert.equal(sql(container, `SELECT has_function_privilege('yhcpower_catalog_delete_owner',
      'public.catalog_stop_geo_monthly(uuid,text,text,uuid)','EXECUTE')`), "t");
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
        ('${uid(1)}','PRICE_AREA','GLOBAL',now(),'${actor}'),
        ('${uid(2)}','PRICE_AREA','GLOBAL',now(),'${actor}'),
        ('${uid(3)}','PRICE_AREA','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES
        ('${uid(101)}','${uid(1)}',1,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','1.0.0'),
        ('${uid(102)}','${uid(2)}',1,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','1.0.0'),
        ('${uid(106)}','${uid(3)}',1,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES
        ('${uid(201)}','${uid(101)}','TEST_SOURCE','synthetic://stopped-area'),
        ('${uid(202)}','${uid(102)}','TEST_SOURCE','synthetic://other-area'),
        ('${uid(206)}','${uid(106)}','TEST_SOURCE','synthetic://restricted-role-area');
      INSERT INTO price_area(release_id,price_area_code,display_name) VALUES
        ('${uid(101)}','STOPPED_AREA','停用区域'),
        ('${uid(102)}','OTHER_AREA','独立区域'),
        ('${uid(106)}','RESTRICTED_AREA','受限角色价区');
      INSERT INTO catalog_release_business_month(release_id,business_month) VALUES
        ('${uid(101)}','2026-01'),('${uid(102)}','2026-01'),('${uid(106)}','2026-01');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id IN ('${uid(101)}','${uid(102)}','${uid(106)}');`);
    const preview = JSON.parse(sql(container,
      `SELECT public.catalog_geo_monthly_stop_preview('${uid(101)}','2026-02')`));
    assert.equal(preview.blocked, false);
    assert.equal(preview.effectiveMonth, "2026-02");
    const result = JSON.parse(sql(container,
      `SELECT public.catalog_stop_geo_monthly('${uid(101)}','2026-02','${preview.fingerprint}','${actor}')`));
    assert.equal(result.status, "STOPPED");
    assert.equal(sql(container, `SELECT reason FROM public.catalog_current_absence
      WHERE category_code='PRICE_AREA' AND business_key->>'priceAreaCode'='STOPPED_AREA'`), "STOPPED");
    assert.equal(sql(container, `SELECT to_char(valid_from AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI')
      FROM public.catalog_current_absence WHERE category_code='PRICE_AREA'`), "2026-02-01 00:00");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release
      WHERE release_id IN ('${uid(101)}','${uid(102)}') AND status='PUBLISHED'`), "2");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_current_absence
      WHERE reason='STOPPED' AND valid_from<='2026-01-15 00:00+00'::timestamptz`), "0");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_current_absence
      WHERE reason='STOPPED' AND valid_from<='2026-02-15 00:00+00'::timestamptz
        AND business_key->>'priceAreaCode'='STOPPED_AREA'`), "1");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_current_absence
      WHERE business_key->>'priceAreaCode'='OTHER_AREA'`), "0");
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
        ('${uid(10)}','ADMIN_REGION','GLOBAL',now(),'${actor}'),
        ('${uid(11)}','ADMIN_REGION','GLOBAL',now(),'${actor}'),
        ('${uid(12)}','REGION_PRICE_AREA_BINDING','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES
        ('${uid(110)}','${uid(10)}',1,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','1.0.0'),
        ('${uid(111)}','${uid(11)}',1,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','1.0.0'),
        ('${uid(112)}','${uid(12)}',1,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','2.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES
        ('${uid(210)}','${uid(110)}','TEST_SOURCE','synthetic://country'),
        ('${uid(211)}','${uid(111)}','TEST_SOURCE','synthetic://province'),
        ('${uid(212)}','${uid(112)}','TEST_SOURCE','synthetic://binding');
      INSERT INTO admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active) VALUES
        ('${uid(110)}','CN','中国','COUNTRY',NULL,true),
        ('${uid(111)}','CN_STOP_TEST','测试省份','PROVINCE','${uid(110)}',true);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id IN ('${uid(110)}','${uid(111)}');
      INSERT INTO region_price_area_binding_v2(release_id,region_object_id,price_area_object_id,coverage_type,is_default)
        VALUES ('${uid(112)}','${uid(11)}','${uid(1)}','PROVINCE_DEFAULT',true);
      INSERT INTO catalog_release_business_month(release_id,business_month)
        VALUES ('${uid(112)}','2026-01');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(112)}';`);
    sql(container, `INSERT INTO catalog_price_area_country(price_area_object_id,country_code)
      VALUES ('${uid(3)}','CN') ON CONFLICT DO NOTHING;`);
    const publishedPort = docker(["port", container, "5432/tcp"]).stdout.trim();
    const port = publishedPort.match(/:(\d+)$/)?.[1];
    assert.ok(port, publishedPort);
    const deletePassword = randomBytes(18).toString("hex");
    sql(container, `ALTER ROLE yhcpower_catalog_delete_owner LOGIN PASSWORD '${deletePassword}'`);
    const readback = spawnSync("python", [fileURLToPath(new URL("catalog_geo_stop_readback.py", import.meta.url))], {
      encoding: "utf8", shell: false,
      env: { ...process.env,
        CATALOG_TEST_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/catalog_test`,
        CATALOG_DELETE_TEST_URL: `postgresql://yhcpower_catalog_delete_owner:${deletePassword}@127.0.0.1:${port}/catalog_test` },
    });
    assert.equal(readback.status, 0, `${readback.stdout}\n${readback.stderr}`);
    assert.equal(sql(container, `SELECT reason FROM public.catalog_current_absence
      WHERE category_code='PRICE_AREA' AND business_key->>'priceAreaCode'='RESTRICTED_AREA'`), "STOPPED");
    const unrelatedPreview = JSON.parse(sql(container,
      `SELECT public.catalog_geo_monthly_stop_preview('${uid(102)}','2026-02')`));
    sql(container, `INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(105)}','${uid(2)}',2,'DRAFT','2026-02-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES ('${uid(205)}','${uid(105)}','TEST_SOURCE','synthetic://other-area-new-month');
      INSERT INTO price_area(release_id,price_area_code,display_name)
      VALUES ('${uid(105)}','OTHER_AREA','独立区域二月价');
      INSERT INTO catalog_release_business_month(release_id,business_month)
      VALUES ('${uid(105)}','2026-02');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(105)}';`);
    const stale = docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test",
      "-v", "ON_ERROR_STOP=1", "-qAt"],
    `SELECT public.catalog_stop_geo_monthly('${uid(102)}','2026-02','${unrelatedPreview.fingerprint}','${actor}')`, true);
    assert.notEqual(stale.status, 0);
    assert.match(stale.stderr, /CATALOG_STOP_SELECTION_CHANGED/);
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_current_absence
      WHERE business_key->>'priceAreaCode'='OTHER_AREA'`), "0");
    const duplicateStop = JSON.parse(sql(container,
      `SELECT public.catalog_geo_monthly_stop_preview('${uid(101)}','2026-02')`));
    assert.equal(duplicateStop.blocked, true);
    sql(container, `INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(103)}','${uid(1)}',2,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES ('${uid(203)}','${uid(103)}','TEST_SOURCE','synthetic://old-month-revision');
      INSERT INTO price_area(release_id,price_area_code,display_name)
      VALUES ('${uid(103)}','STOPPED_AREA','旧月份修订');
      INSERT INTO catalog_release_business_month(release_id,business_month)
      VALUES ('${uid(103)}','2026-01');
      UPDATE catalog_release SET status='INACTIVE' WHERE release_id='${uid(101)}';
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(103)}';`);
    const oldMonthRevision = JSON.parse(sql(container,
      `SELECT public.catalog_geo_monthly_stop_preview('${uid(103)}','2026-02')`));
    assert.equal(oldMonthRevision.blocked, true);
    sql(container, `INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(104)}','${uid(1)}',3,'DRAFT','2026-03-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES ('${uid(204)}','${uid(104)}','TEST_SOURCE','synthetic://republication');
      INSERT INTO price_area(release_id,price_area_code,display_name)
      VALUES ('${uid(104)}','STOPPED_AREA','三月明确再发布');
      INSERT INTO catalog_release_business_month(release_id,business_month)
      VALUES ('${uid(104)}','2026-03');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(104)}';`);
    const republished = JSON.parse(sql(container,
      `SELECT public.catalog_geo_monthly_stop_preview('${uid(104)}','2026-04')`));
    assert.equal(republished.blocked, false);
    const marchReadback = spawnSync("python", [fileURLToPath(new URL("catalog_geo_stop_readback.py", import.meta.url))], {
      encoding: "utf8", shell: false,
      env: { ...process.env, CATALOG_TEST_EXPECT_MARCH: "1",
        CATALOG_TEST_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/catalog_test`,
        CATALOG_DELETE_TEST_URL: `postgresql://yhcpower_catalog_delete_owner:${deletePassword}@127.0.0.1:${port}/catalog_test` },
    });
    assert.equal(marchReadback.status, 0, `${marchReadback.stdout}\n${marchReadback.stderr}`);
  } finally {
    docker(["rm", "-f", container], undefined, true);
  }
});
