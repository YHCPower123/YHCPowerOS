import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const up = new URL("../../database/postgres/migrations/000030_catalog_data_revision.up.sql", import.meta.url);
const down = new URL("../../database/postgres/migrations/000030_catalog_data_revision.down.sql", import.meta.url);
const migrationDirectory = fileURLToPath(new URL("../../database/postgres/migrations/", import.meta.url));
const sourceDirectory = fileURLToPath(new URL("../../services/platform-api/src/", import.meta.url));
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function docker(args, input, allowFailure = false) {
  const result = spawnSync("docker", args, { cwd: root, encoding: "utf8", input, shell: false });
  if (!allowFailure && result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`);
  return result;
}
function sql(name, source, allowFailure = false) {
  return docker(["exec", "-i", name, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"], source, allowFailure);
}
async function ready(name) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (sql(name, "SELECT 1", true).status === 0) return;
    await wait(500);
  }
  throw new Error("PostgreSQL readiness timeout");
}

test("formal-data revision advances transactionally without draft-only false updates", async () => {
  assert.ok(existsSync(up), "missing formal-data revision up migration");
  assert.ok(existsSync(down), "missing formal-data revision down migration");
  const name = `yhcpower-catalog-revision-${randomUUID()}`;
  const password = randomBytes(18).toString("hex");
  try {
    docker(["run", "--detach", "--name", name, "--tmpfs", "/var/lib/postgresql/data", "-e", `POSTGRES_PASSWORD=${password}`, "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    await ready(name);
    sql(name, `
      CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      GRANT USAGE,CREATE ON SCHEMA public TO yhcpower_app;
      CREATE TABLE public.schema_migration(version text PRIMARY KEY);
      CREATE TABLE public.catalog_release(release_id uuid PRIMARY KEY, status text NOT NULL);
      CREATE TABLE public.tou_price_area_source(target_price_area_object_id uuid PRIMARY KEY, source_price_area_object_id uuid NOT NULL);
      CREATE TABLE public.catalog_current_absence(absence_id uuid PRIMARY KEY);
      CREATE TABLE public.catalog_tou_monthly_stop(stop_id uuid PRIMARY KEY);
      ALTER TABLE public.schema_migration OWNER TO yhcpower_app;
      ALTER TABLE public.catalog_release OWNER TO yhcpower_app;
      ALTER TABLE public.tou_price_area_source OWNER TO yhcpower_app;
      ALTER TABLE public.catalog_current_absence OWNER TO yhcpower_app;
      ALTER TABLE public.catalog_tou_monthly_stop OWNER TO yhcpower_app;
    `);
    sql(name, `SET ROLE yhcpower_app;\n${readFileSync(up, "utf8")}`);
    const revision = () => Number(sql(name, "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true;").stdout.trim());
    assert.equal(revision(), 1);
    const release = randomUUID();
    sql(name, `INSERT INTO public.catalog_release VALUES('${release}','DRAFT');`);
    sql(name, `UPDATE public.catalog_release SET status='DRAFT' WHERE release_id='${release}';`);
    assert.equal(revision(), 1, "draft-only changes cannot make a ready data artifact stale");
    sql(name, `UPDATE public.catalog_release SET status='PUBLISHED' WHERE release_id='${release}';`);
    assert.equal(revision(), 2);
    sql(name, `BEGIN; UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id='${release}'; ROLLBACK;`);
    assert.equal(revision(), 2, "rolled-back formal change must not advance revision");
    sql(name, `UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id='${release}';`);
    assert.equal(revision(), 3);
    sql(name, `DELETE FROM public.catalog_release WHERE release_id='${release}';`);
    assert.equal(revision(), 4, "physical deletion must make old artifact stale");
    sql(name, `INSERT INTO public.tou_price_area_source VALUES('${randomUUID()}','${randomUUID()}');`);
    assert.equal(revision(), 5);
    sql(name, `INSERT INTO public.catalog_current_absence VALUES('${randomUUID()}');`);
    assert.equal(revision(), 6);
    sql(name, `INSERT INTO public.catalog_tou_monthly_stop VALUES('${randomUUID()}');`);
    assert.equal(revision(), 7);
    assert.notEqual(sql(name, "SET ROLE yhcpower_runtime; UPDATE public.catalog_formal_data_revision SET revision=999;", true).status, 0);
    assert.equal(revision(), 7);
    sql(name, `SET ROLE yhcpower_app;\n${readFileSync(down, "utf8")}`);
    assert.equal(sql(name, "SELECT to_regclass('public.catalog_formal_data_revision') IS NULL;").stdout.trim(), "t");
  } finally {
    docker(["rm", "--force", "--volumes", name], undefined, true);
  }
});

test("migration 30 composes with 1-29 and distributes an exact V22 formal price", async () => {
  const name = `yhcpower-catalog-full-${randomUUID()}`;
  const password = randomBytes(18).toString("hex");
  try {
    docker(["run", "--detach", "--name", name, "--tmpfs", "/var/lib/postgresql/data",
      "-p", "127.0.0.1::5432", "-e", `POSTGRES_PASSWORD=${password}`,
      "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    await ready(name);
    sql(name, `CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      CREATE ROLE yhcpower_catalog_delete_owner NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      GRANT USAGE,CREATE ON SCHEMA public TO yhcpower_app;`);
    for (let number = 1; number <= 30; number += 1) {
      const file = readdirSync(migrationDirectory).find((item) => item.startsWith(String(number).padStart(6, "0") + "_") && item.endsWith(".up.sql"));
      assert.ok(file, `migration ${number} missing`);
      sql(name, readFileSync(new URL(`../../database/postgres/migrations/${file}`, import.meta.url), "utf8"));
      if (number === 10) sql(name, "ALTER TABLE public.catalog_ui_generation OWNER TO yhcpower_app;");
      if (number === 16) sql(name, `DO $$ DECLARE item record; BEGIN
        FOR item IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
          EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',item.tablename);
        END LOOP;
      END $$;`);
    }
    sql(name, `INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
      ('${uid(1)}','PRICE_AREA','GLOBAL',now(),'${uid(9)}'),
      ('${uid(3)}','PROXY_TARIFF','GLOBAL',now(),'${uid(9)}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES
      ('${uid(2)}','${uid(1)}',1,'DRAFT','2022-12-31 16:00:00+00',now(),'${uid(9)}','1.0.0'),
      ('${uid(4)}','${uid(3)}',1,'DRAFT','2025-12-31 16:00:00+00',now(),'${uid(9)}','3.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator,source_version,sha256) VALUES
      ('${uid(12)}','${uid(2)}','TEST_SOURCE','synthetic://area','test','${"a".repeat(64)}'),
      ('${uid(14)}','${uid(4)}','APPROVED_V22_WORKBOOK_ROW','synthetic://v22-row','V22','${"b".repeat(64)}');
      INSERT INTO price_area(release_id,price_area_code,display_name) VALUES ('${uid(2)}','TEST_AREA','测试区域');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${uid(9)}' WHERE release_id='${uid(2)}';
      INSERT INTO proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,user_category,user_type,
        voltage_level,billing_mode,billing_period,currency,energy_unit,tax_included,price_component,data_status)
      VALUES ('${uid(4)}','${uid(1)}','${uid(2)}','工商业用电','常规代理购电','10千伏','单一制',
        '2026-01','CNY','CNY/kWh',true,'TOTAL_RETAIL_TOU','V22_APPROVED');
      INSERT INTO proxy_tariff_rate_v3(release_id,tier_code,energy_price) VALUES ('${uid(4)}','FLAT',0.670000);
      INSERT INTO proxy_tariff_component_v3(release_id,component_code,energy_price) VALUES ('${uid(4)}','LINE_LOSS_FEE',0.010000);
      INSERT INTO proxy_tariff_v22_detail(release_id,source_price_area_name,province_code,agency_price_cny_kwh,
        workbook_sha256,sheet_row,source_locator) VALUES
        ('${uid(4)}','测试区域','CN_P_11',0.300100,'${"b".repeat(64)}',42,'synthetic://v22-row');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${uid(9)}' WHERE release_id='${uid(4)}';`);
    const port = docker(["port", name, "5432/tcp"]).stdout.trim().match(/:(\d+)$/)?.[1];
    assert.ok(port, "PostgreSQL test port missing");
    const result = spawnSync("py", ["-3", "-m", "pytest", "services/platform-api/tests/test_catalog_distribution.py::test_full_migration_postgres_snapshot_matches_v2_formal_selection", "-q"],
      { cwd: root, encoding: "utf8", shell: false, env: { ...process.env, PYTHONPATH: sourceDirectory,
        YHCPOWER_CATALOG_DISTRIBUTION_TEST_DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/catalog_test` } });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  } finally {
    docker(["rm", "--force", "--volumes", name], undefined, true);
  }
});
