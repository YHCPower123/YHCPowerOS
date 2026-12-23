import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const migrations = fileURLToPath(new URL("../../database/postgres/migrations/", import.meta.url));
const roleBootstrap = fileURLToPath(new URL("../../deploy/postgres/bootstrap-runtime-role.sh", import.meta.url));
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
function migrationDown(container, number) {
  const name = readdirSync(migrations).find((item) => item.startsWith(String(number).padStart(6, "0") + "_") && item.endsWith(".down.sql"));
  assert.ok(name, `down migration ${number} is missing`);
  sql(container, readFileSync(new URL(name, `file:///${migrations.replaceAll("\\", "/")}/`), "utf8"));
}

test("GEO binding exact deletion leaves a cross-object business-key gap", async () => {
  const container = `yhcpower-geo-delete-${randomUUID()}`;
  try {
    docker(["run", "--detach", "--name", container, "--tmpfs", "/var/lib/postgresql/data",
      "-e", `POSTGRES_PASSWORD=${randomBytes(18).toString("hex")}`, "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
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
    for (let number = 17; number <= 23; number += 1) migration(container, number);
    sql(container, `DO $$ DECLARE item record; BEGIN
      FOR item IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
        EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',item.tablename);
      END LOOP; END $$;`);
    migration(container, 24);
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
        ('${uid(1)}','REGION_PRICE_AREA_BINDING','GLOBAL',now(),'${actor}'),
        ('${uid(2)}','REGION_PRICE_AREA_BINDING','GLOBAL',now(),'${actor}'),
        ('${uid(3)}','REGION_PRICE_AREA_BINDING','GLOBAL',now(),'${actor}'),
        ('${uid(11)}','ADMIN_REGION','GLOBAL',now(),'${actor}'),
        ('${uid(21)}','PRICE_AREA','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,schema_version) VALUES
        ('${uid(101)}','${uid(11)}',1,'DRAFT','2025-12-31 16:00+00',NULL,now(),'${actor}','1.0.0'),
        ('${uid(201)}','${uid(21)}',1,'DRAFT','2025-12-31 16:00+00',NULL,now(),'${actor}','1.0.0'),
        ('${uid(301)}','${uid(1)}',1,'DRAFT','2025-12-31 16:00+00',NULL,now(),'${actor}','2.0.0'),
        ('${uid(302)}','${uid(2)}',1,'DRAFT','2026-06-30 16:00+00','2026-08-31 16:00+00',now(),'${actor}','2.0.0'),
        ('${uid(303)}','${uid(3)}',1,'DRAFT','2026-09-30 16:00+00',NULL,now(),'${actor}','2.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES
        ('${uid(401)}','${uid(101)}','TEST_SOURCE','synthetic://region'),
        ('${uid(402)}','${uid(201)}','TEST_SOURCE','synthetic://area'),
        ('${uid(403)}','${uid(301)}','TEST_SOURCE','synthetic://jan'),
        ('${uid(404)}','${uid(302)}','TEST_SOURCE','synthetic://jul'),
        ('${uid(405)}','${uid(303)}','TEST_SOURCE','synthetic://oct');
      INSERT INTO admin_region(release_id,region_code,display_name,region_level,active)
        VALUES ('${uid(101)}','TEST_PROVINCE','测试省','COUNTRY',true);
      INSERT INTO price_area(release_id,price_area_code,display_name)
        VALUES ('${uid(201)}','TEST_AREA','测试价区');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id IN ('${uid(101)}','${uid(201)}');
      INSERT INTO region_price_area_binding_v2(release_id,region_object_id,price_area_object_id,coverage_type,is_default) VALUES
        ('${uid(301)}','${uid(11)}','${uid(21)}','COMBINATION',false),
        ('${uid(302)}','${uid(11)}','${uid(21)}','COMBINATION',false),
        ('${uid(303)}','${uid(11)}','${uid(21)}','COMBINATION',false);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id IN ('${uid(301)}','${uid(302)}','${uid(303)}');
    `);
    migrationDown(container, 24);
    assert.equal(sql(container, `SELECT rolname FROM pg_roles WHERE oid=(SELECT relowner FROM pg_class
      WHERE oid='public.catalog_proxy_v22_delete_ticket'::regclass)`).stdout.trim(), "yhcpower_app");
    migration(container, 24);
    const preview = JSON.parse(sql(container,
      `SELECT catalog_geo_binding_delete_preview('${uid(302)}')`).stdout.trim());
    assert.equal(preview.regionObjectId, uid(11));
    assert.equal(preview.coverageType, "COMBINATION");
    assert.equal(preview.gapValidTo, "2026-09-30T16:00:00+00:00");
    assert.equal(preview.blocked, false);
    // The fixture's yhcpower_app is NOSUPERUSER. Deployment uses this role as
    // a migration owner; the actual 18205 API connects as yhcpower_runtime.
    const appTicket = sql(container,
      `SET ROLE yhcpower_app; INSERT INTO catalog_geo_binding_delete_ticket(transaction_id,release_id,object_id)
       VALUES (txid_current(),'${uid(302)}','${uid(2)}')`, true);
    assert.notEqual(appTicket.status, 0);
    assert.match(appTicket.stderr, /permission denied/);
    const bootstrap = readFileSync(roleBootstrap, "utf8");
    const rerunGrants = `GRANT CONNECT ON DATABASE catalog_test TO yhcpower_runtime;${bootstrap
      .split("GRANT CONNECT ON DATABASE ${PGDATABASE} TO yhcpower_runtime;")[1]
      .split("\nSQL\n")[0]
      .replaceAll("\\$", "$")}`;
    sql(container, rerunGrants);
    for (const protectedTable of ["catalog_proxy_v22_delete_ticket", "catalog_tou_exact_delete_ticket",
      "catalog_geo_binding_delete_ticket", "catalog_proxy_v22_delete_audit",
      "catalog_tou_exact_delete_audit", "catalog_tou_current_delete_audit",
      "catalog_geo_binding_delete_audit"]) {
      assert.equal(sql(container, `SELECT has_table_privilege('yhcpower_runtime','public.${protectedTable}','INSERT')`).stdout.trim(), "f");
      assert.equal(sql(container, `SELECT has_table_privilege('yhcpower_runtime','public.${protectedTable}','DELETE')`).stdout.trim(), "f");
    }
    assert.equal(sql(container,
      "SELECT has_table_privilege('yhcpower_runtime','public.catalog_current_absence','INSERT')").stdout.trim(), "f");
    assert.equal(sql(container,
      "SELECT has_table_privilege('yhcpower_runtime','public.catalog_current_absence','SELECT')").stdout.trim(), "t");
    const runtimeTicket = sql(container,
      `SET ROLE yhcpower_runtime; INSERT INTO catalog_geo_binding_delete_ticket(transaction_id,release_id,object_id)
       VALUES (txid_current(),'${uid(302)}','${uid(2)}')`, true);
    assert.notEqual(runtimeTicket.status, 0);
    assert.match(runtimeTicket.stderr, /permission denied/);
    const directPayload = sql(container,
      `DELETE FROM region_price_area_binding_v2 WHERE release_id='${uid(302)}'`, true);
    assert.notEqual(directPayload.status, 0);
    assert.match(directPayload.stderr, /PUBLISHED_RELEASE_IMMUTABLE/);
    const direct = sql(container,
      `UPDATE catalog_release SET status='INACTIVE' WHERE release_id='${uid(302)}'`, true);
    assert.notEqual(direct.status, 0);
    assert.match(direct.stderr, /GEO_CURRENT_EXACT_DELETE_REQUIRED/);
    const unauthorized = sql(container,
      `SET ROLE yhcpower_runtime; SELECT catalog_delete_geo_binding_exact('${uid(302)}','${preview.fingerprint}','${actor}')`, true);
    assert.notEqual(unauthorized.status, 0);
    assert.match(unauthorized.stderr, /permission denied/);
    const stale = sql(container,
      `SELECT catalog_delete_geo_binding_exact('${uid(302)}','stale','${actor}')`, true);
    assert.notEqual(stale.status, 0);
    assert.match(stale.stderr, /CATALOG_DELETE_SELECTION_CHANGED/);
    sql(container, `CREATE FUNCTION public.test_block_geo_binding_delete() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'TEST_BLOCK_GEO_BINDING_DELETE'; END $$;
      CREATE TRIGGER test_block_geo_binding_delete BEFORE DELETE ON public.region_price_area_binding_v2
      FOR EACH ROW EXECUTE FUNCTION public.test_block_geo_binding_delete();`);
    const rolledBack = sql(container,
      `SELECT catalog_delete_geo_binding_exact('${uid(302)}','${preview.fingerprint}','${actor}')`, true);
    assert.notEqual(rolledBack.status, 0);
    assert.match(rolledBack.stderr, /TEST_BLOCK_GEO_BINDING_DELETE/);
    assert.equal(sql(container, `SELECT status FROM catalog_release WHERE release_id='${uid(302)}'`).stdout.trim(), "PUBLISHED");
    assert.equal(sql(container, "SELECT count(*) FROM catalog_current_absence WHERE category_code='REGION_PRICE_AREA_BINDING'").stdout.trim(), "0");
    assert.equal(sql(container, "SELECT count(*) FROM catalog_geo_binding_delete_ticket").stdout.trim(), "0");
    sql(container, "DROP TRIGGER test_block_geo_binding_delete ON public.region_price_area_binding_v2; DROP FUNCTION public.test_block_geo_binding_delete();");
    const deleted = JSON.parse(sql(container,
      `SELECT catalog_delete_geo_binding_exact('${uid(302)}','${preview.fingerprint}','${actor}')`).stdout.trim());
    assert.equal(deleted.status, "DELETED");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id='${uid(302)}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_object WHERE object_id='${uid(2)}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id IN ('${uid(301)}','${uid(303)}')`).stdout.trim(), "2");
    assert.equal(sql(container, `SELECT business_key->>'regionObjectId' FROM catalog_current_absence WHERE deleted_release_id='${uid(302)}'`).stdout.trim(), uid(11));
    assert.equal(sql(container, `SELECT business_key->>'coverageType' FROM catalog_current_absence WHERE deleted_release_id='${uid(302)}'`).stdout.trim(), "COMBINATION");
    assert.equal(sql(container, `SELECT valid_to AT TIME ZONE 'Asia/Shanghai' FROM catalog_current_absence WHERE deleted_release_id='${uid(302)}'`).stdout.trim(), "2026-10-01 00:00:00");
  } finally {
    docker(["rm", "--force", "--volumes", container], undefined, true);
  }
});
