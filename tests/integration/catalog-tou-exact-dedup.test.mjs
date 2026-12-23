import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const migrations = fileURLToPath(new URL("../../database/postgres/migrations/", import.meta.url));
const uid = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const areaObject = "e8b46d7a-109c-57b2-ae97-e41fd96d712b";
const areaRelease = uid(11);
const keepObject = "f0691946-5f21-51e8-80b9-46d8f7408e9d";
const keepRelease = "36350fe4-2edc-5f1a-be9e-74f67dd24b97";
const targetObject = "3c567036-7848-50ec-bde1-d379a3394ede";
const targetRelease = "bdd1779f-5e02-5e0d-b199-a5a61f37a0d5";
const actor = uid(99);
const sourceHash = "252d45a9e2907894bc20d6421862d6371fc745f3cc9f26fbb7a961c1de670b70";

function docker(args, input, allowFailure = false) {
  const result = spawnSync("docker", args, { encoding: "utf8", input, shell: false });
  if (!allowFailure && result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`);
  return result;
}
function sql(container, statement, allowFailure = false) {
  return docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test",
    "-v", "ON_ERROR_STOP=1", "-qAt"], statement, allowFailure);
}
function applyMigration(container, number) {
  const name = readdirSync(migrations).find((item) => item.startsWith(String(number).padStart(6, "0") + "_") && item.endsWith(".up.sql"));
  assert.ok(name, `migration ${number} is missing`);
  sql(container, readFileSync(new URL(name, `file:///${migrations.replaceAll("\\", "/")}/`), "utf8"));
  if (number === 10) sql(container, "ALTER TABLE public.catalog_ui_generation OWNER TO yhcpower_app;");
}

test("exact TOU de-dup is source-bound, guarded and transactional", async () => {
  const container = `yhcpower-tou-dedup-${randomUUID()}`;
  const password = randomBytes(18).toString("hex");
  try {
    docker(["run", "--detach", "--name", container, "--tmpfs", "/var/lib/postgresql/data",
      "-e", `POSTGRES_PASSWORD=${password}`, "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (docker(["exec", container, "pg_isready", "-U", "postgres", "-d", "catalog_test"], undefined, true).status === 0) {
        ready = true; break;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.ok(ready);
    sql(container, "CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;");
    for (let number = 1; number <= 16; number += 1) applyMigration(container, number);
    // The live dev catalog tables are owned by the migration role. Match that
    // ownership here so SECURITY DEFINER permissions are tested faithfully.
    sql(container, `DO $$ DECLARE item record; BEGIN
      FOR item IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
        EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',item.tablename);
      END LOOP;
    END $$;`);
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
        ('${areaObject}','PRICE_AREA','GLOBAL',now(),'${actor}'),
        ('${keepObject}','TOU_PLAN','GLOBAL',now(),'${actor}'),
        ('${targetObject}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES
        ('${areaRelease}','${areaObject}',1,'DRAFT','2025-09-30 16:00+00',now(),'${actor}','1.0.0'),
        ('${keepRelease}','${keepObject}',1,'DRAFT','2025-09-30 16:00+00',now(),'${actor}','3.0.0'),
        ('${targetRelease}','${targetObject}',1,'DRAFT','2025-09-30 16:00+00',now(),'${actor}','3.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator,source_version,sha256) VALUES
        ('${uid(12)}','${areaRelease}','TEST_SOURCE','synthetic://area','test','${sourceHash}'),
        ('${uid(22)}','${keepRelease}','APPROVED_BASE_TABLE','synthetic://tianjin/base','TJ-2025-B','${sourceHash}'),
        ('${uid(32)}','${targetRelease}','IMPORTED_SOURCE_FILE','synthetic://tianjin/import','TJ-2025-B','${sourceHash}');
      INSERT INTO price_area(release_id,price_area_code,display_name) VALUES ('${areaRelease}','TIANJIN','天津电网');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}' WHERE release_id='${areaRelease}';
      INSERT INTO tou_plan_v3(release_id,price_area_object_id,price_area_release_id,display_name,
        applicable_cities,applicable_user_categories,applicable_user_types) VALUES
        ('${keepRelease}','${areaObject}','${areaRelease}','天津电网 · TJ-2025-B',ARRAY['ALL'],ARRAY['工商业用电'],ARRAY['单一制','两部制']),
        ('${targetRelease}','${areaObject}','${areaRelease}','12省分时时段',ARRAY['ALL'],ARRAY['工商业用电'],ARRAY['单一制','两部制']);
      INSERT INTO tou_period_v3(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order) VALUES
        ('${keepRelease}',10,'ALL_DAYS',0,720,'FLAT',1),('${keepRelease}',10,'ALL_DAYS',720,1440,'PEAK',2),
        ('${targetRelease}',10,'ALL_DAYS',0,720,'FLAT',1),('${targetRelease}',10,'ALL_DAYS',720,1440,'PEAK',2);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id IN ('${keepRelease}','${targetRelease}');
    `);
    for (let number = 17; number <= 20; number += 1) applyMigration(container, number);

    const preview = JSON.parse(sql(container,
      `SELECT public.catalog_tou_duplicate_preview('${targetRelease}','${keepRelease}')`).stdout.trim());
    assert.equal(preview.targetReleaseId, targetRelease);
    assert.equal(preview.keepReleaseId, keepRelease);
    assert.equal(preview.targetDisplayName, "12省分时时段");
    assert.equal(preview.keepDisplayName, "天津电网 · TJ-2025-B");
    assert.equal(preview.periodCount, 2);
    assert.ok(preview.fingerprint);

    const runtimeTicket = sql(container, `SET ROLE yhcpower_runtime;
      INSERT INTO public.catalog_tou_exact_delete_ticket(transaction_id,release_id,object_id)
      VALUES (txid_current(),'${targetRelease}','${targetObject}');`, true);
    assert.notEqual(runtimeTicket.status, 0, "runtime forged a delete ticket");
    const runtimeDelete = sql(container, `SET ROLE yhcpower_runtime;
      SELECT public.catalog_dedup_tou_exact('${targetRelease}','${keepRelease}',
        '${preview.fingerprint}','${actor}');`, true);
    assert.notEqual(runtimeDelete.status, 0, "runtime invoked the maintenance-only delete function");
    assert.match(runtimeDelete.stderr, /permission denied for function catalog_dedup_tou_exact/);
    const directDelete = sql(container, `SET ROLE yhcpower_app;
      DELETE FROM public.tou_period_v3 WHERE release_id='${targetRelease}';`, true);
    assert.notEqual(directDelete.status, 0, "table owner directly deleted published TOU periods");
    assert.match(directDelete.stderr, /PUBLISHED_RELEASE_IMMUTABLE/);
    const wrongKeep = sql(container, `SELECT public.catalog_dedup_tou_exact('${targetRelease}',
      '${areaRelease}','${preview.fingerprint}','${actor}')`, true);
    assert.notEqual(wrongKeep.status, 0, "unrelated keep release was accepted");
    assert.match(wrongKeep.stderr, /CATALOG_DELETE_TARGET_NOT_FOUND/);
    const stale = sql(container, `SELECT public.catalog_dedup_tou_exact('${targetRelease}',
      '${keepRelease}','stale fingerprint','${actor}')`, true);
    assert.notEqual(stale.status, 0, "stale confirmation deleted TOU");
    assert.match(stale.stderr, /CATALOG_DELETE_SELECTION_CHANGED/);

    sql(container, `
      INSERT INTO public.catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${uid(40)}','PROXY_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(41)}','${uid(40)}',1,'DRAFT','2025-09-30 16:00+00',now(),'${actor}','3.0.0');
      INSERT INTO public.proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,
        tou_plan_release_id,currency,energy_unit,tax_included,price_component,data_status)
        VALUES ('${uid(41)}','${areaObject}','${areaRelease}','${targetRelease}',
          'CNY','CNY/kWh',true,'TOTAL_RETAIL_TOU','TEST');
    `);
    const referencedPreview = JSON.parse(sql(container,
      `SELECT public.catalog_tou_duplicate_preview('${targetRelease}','${keepRelease}')`).stdout.trim());
    assert.equal(referencedPreview.references.proxyTariffV3, 1);
    const referenced = sql(container, `SELECT public.catalog_dedup_tou_exact('${targetRelease}',
      '${keepRelease}','${referencedPreview.fingerprint}','${actor}')`, true);
    assert.notEqual(referenced.status, 0, "referenced TOU was deleted");
    assert.match(referenced.stderr, /CATALOG_DELETE_REFERENCED/);
    assert.equal(sql(container, `SELECT count(*) FROM public.tou_period_v3 WHERE release_id='${targetRelease}'`).stdout.trim(), "2");
    sql(container, `DELETE FROM public.proxy_tariff_v3 WHERE release_id='${uid(41)}';
      DELETE FROM public.catalog_release WHERE release_id='${uid(41)}';`);

    sql(container, `CREATE FUNCTION public.test_block_tou_delete() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'TEST_BLOCK_TOU_DELETE'; END $$;
      CREATE TRIGGER test_block_tou_delete BEFORE DELETE ON public.tou_plan_v3
      FOR EACH ROW EXECUTE FUNCTION public.test_block_tou_delete();`);
    const blocked = sql(container, `SELECT public.catalog_dedup_tou_exact('${targetRelease}',
      '${keepRelease}','${preview.fingerprint}','${actor}')`, true);
    assert.notEqual(blocked.status, 0, "injected delete failure was ignored");
    assert.match(blocked.stderr, /TEST_BLOCK_TOU_DELETE/);
    assert.equal(sql(container, `SELECT count(*) FROM public.tou_period_v3 WHERE release_id='${targetRelease}'`).stdout.trim(), "2");
    assert.equal(sql(container, `SELECT status FROM public.catalog_release WHERE release_id='${targetRelease}'`).stdout.trim(), "PUBLISHED");
    sql(container, "DROP TRIGGER test_block_tou_delete ON public.tou_plan_v3; DROP FUNCTION public.test_block_tou_delete();");

    const result = JSON.parse(sql(container, `SELECT public.catalog_dedup_tou_exact('${targetRelease}',
      '${keepRelease}','${preview.fingerprint}','${actor}')`).stdout.trim());
    assert.equal(result.status, "DELETED");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_release WHERE release_id='${targetRelease}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_object WHERE object_id='${targetObject}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM public.tou_period_v3 WHERE release_id='${keepRelease}'`).stdout.trim(), "2");
    assert.equal(sql(container, `SELECT status FROM public.catalog_release WHERE release_id='${keepRelease}'`).stdout.trim(), "PUBLISHED");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_tou_exact_delete_ticket`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM public.catalog_tou_exact_delete_audit WHERE target_release_id='${targetRelease}'`).stdout.trim(), "1");
    const down = readFileSync(new URL("000020_tou_exact_dedup.down.sql",
      `file:///${migrations.replaceAll("\\", "/")}/`), "utf8");
    const refusedDown = sql(container, down, true);
    assert.notEqual(refusedDown.status, 0, "schema rollback erased the deletion audit");
    assert.match(refusedDown.stderr, /CATALOG_DELETE_AUDIT_EXISTS_DOWN_REFUSED/);
  } finally {
    docker(["rm", "--force", "--volumes", container], undefined, true);
  }
});
