import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const migrations = fileURLToPath(new URL("../../database/postgres/migrations/", import.meta.url));
const uid = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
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

test("current TOU exact deletion is fingerprinted, atomic and leaves a negative month boundary", async () => {
  const container = `yhcpower-tou-current-${randomUUID()}`;
  try {
    docker(["run", "--detach", "--name", container, "--tmpfs", "/var/lib/postgresql/data",
      "-e", `POSTGRES_PASSWORD=${randomBytes(18).toString("hex")}`, "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (sql(container, "SELECT 1", true).status === 0) {
        ready = true; break;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.ok(ready);
    sql(container, "CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;");
    for (let number = 1; number <= 16; number += 1) migration(container, number);
    // The development catalog uses the migration role as table owner.
    sql(container, `DO $$ DECLARE item record; BEGIN
      FOR item IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
        EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',item.tablename);
      END LOOP;
    END $$;`);
    for (let number = 17; number <= 23; number += 1) migration(container, number);
    sql(container, `DO $$ DECLARE item record; BEGIN
      FOR item IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
        EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',item.tablename);
      END LOOP;
      END $$;`);
    migration(container, 24);
    migration(container, 25);
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
        ('${uid(801)}','PRICE_AREA','GLOBAL',now(),'${actor}'),
        ('${uid(802)}','PRICE_AREA','GLOBAL',now(),'${actor}'),
        ('${uid(811)}','TOU_PLAN','GLOBAL',now(),'${actor}'),
        ('${uid(812)}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,schema_version) VALUES
        ('${uid(821)}','${uid(801)}',1,'DRAFT','2025-12-31 16:00+00',NULL,now(),'${actor}','1.0.0'),
        ('${uid(822)}','${uid(802)}',1,'DRAFT','2025-12-31 16:00+00',NULL,now(),'${actor}','1.0.0'),
        ('${uid(831)}','${uid(811)}',1,'DRAFT','2025-12-31 16:00+00',NULL,now(),'${actor}','3.0.0'),
        ('${uid(832)}','${uid(812)}',1,'DRAFT','2026-06-30 16:00+00','2026-08-31 16:00+00',now(),'${actor}','3.0.0'),
        ('${uid(833)}','${uid(812)}',2,'DRAFT','2026-09-30 16:00+00',NULL,now(),'${actor}','3.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator,source_version,sha256) VALUES
        ('${uid(841)}','${uid(821)}','TEST_SOURCE','synthetic://area/source','test',repeat('a',64)),
        ('${uid(842)}','${uid(822)}','TEST_SOURCE','synthetic://area/target','test',repeat('b',64)),
        ('${uid(851)}','${uid(831)}','APPROVED_BASE_TABLE','synthetic://tou/a','test',repeat('c',64)),
        ('${uid(852)}','${uid(832)}','APPROVED_BASE_TABLE','synthetic://tou/b','test',repeat('d',64)),
        ('${uid(853)}','${uid(833)}','APPROVED_BASE_TABLE','synthetic://tou/c','test',repeat('e',64));
      INSERT INTO price_area(release_id,price_area_code,display_name) VALUES
        ('${uid(821)}','SOURCE','来源区'),('${uid(822)}','TARGET','借用区');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id IN ('${uid(821)}','${uid(822)}');
      INSERT INTO tou_price_area_source(target_price_area_object_id,source_price_area_object_id)
        VALUES ('${uid(802)}','${uid(801)}');
      INSERT INTO tou_plan_v3(release_id,price_area_object_id,price_area_release_id,display_name,
        applicable_cities,applicable_user_categories,applicable_user_types) VALUES
        ('${uid(831)}','${uid(801)}','${uid(821)}','A',ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]),
        ('${uid(832)}','${uid(801)}','${uid(821)}','B',ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]),
        ('${uid(833)}','${uid(801)}','${uid(821)}','C',ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO tou_period_v3(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order) VALUES
        ('${uid(831)}',1,'ALL_DAYS',0,1440,'FLAT',1),
        ('${uid(832)}',7,'ALL_DAYS',0,1440,'PEAK',1),
        ('${uid(833)}',10,'ALL_DAYS',0,1440,'VALLEY',1);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id IN ('${uid(831)}','${uid(832)}','${uid(833)}');
    `);
    const preview = JSON.parse(sql(container,
      `SELECT public.catalog_tou_current_delete_preview('${uid(832)}')`).stdout.trim());
    assert.equal(preview.sourcePriceAreaObjectId, uid(801));
    assert.equal(preview.validFrom, "2026-06-30T16:00:00+00:00");
    assert.equal(preview.gapValidTo, "2026-09-30T16:00:00+00:00");
    assert.equal(preview.sameObjectReleaseCount, 2);
    assert.equal(preview.otherObjectReleases[0].releaseId, uid(833));
    assert.deepEqual(preview.affectedTargetPriceAreaObjectIds, [uid(802)]);
    assert.equal(preview.blocked, false);
    const oldInactivate = sql(container,
      `UPDATE catalog_release SET status='INACTIVE' WHERE release_id='${uid(833)}'`, true);
    assert.notEqual(oldInactivate.status, 0);
    assert.match(oldInactivate.stderr, /TOU_CURRENT_EXACT_DELETE_REQUIRED/);
    sql(container, `BEGIN;
      INSERT INTO catalog_tou_exact_delete_ticket(transaction_id,release_id,object_id)
        VALUES (txid_current(),'${uid(833)}','${uid(812)}');
      UPDATE catalog_release SET status='INACTIVE' WHERE release_id='${uid(833)}';
      ROLLBACK;`);
    assert.equal(sql(container, `SELECT status FROM catalog_release WHERE release_id='${uid(833)}'`).stdout.trim(), "PUBLISHED");
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${uid(803)}','PRICE_AREA','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(823)}','${uid(803)}',1,'DRAFT','2025-12-31 16:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator,source_version,sha256)
        VALUES ('${uid(843)}','${uid(823)}','TEST_SOURCE','synthetic://area/late','test',repeat('f',64));
      INSERT INTO price_area(release_id,price_area_code,display_name)
        VALUES ('${uid(823)}','LATE_TARGET','后来借用区');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(823)}';
      INSERT INTO tou_price_area_source(target_price_area_object_id,source_price_area_object_id)
        VALUES ('${uid(803)}','${uid(801)}');
    `);
    const newMapping = sql(container,
      `SELECT public.catalog_delete_tou_current_exact('${uid(832)}','${preview.fingerprint}','${actor}')`, true);
    assert.notEqual(newMapping.status, 0);
    assert.match(newMapping.stderr, /CATALOG_DELETE_SELECTION_CHANGED/);
    sql(container, `DELETE FROM tou_price_area_source WHERE target_price_area_object_id='${uid(803)}'`);
    const stale = sql(container,
      `SELECT public.catalog_delete_tou_current_exact('${uid(832)}','stale','${actor}')`, true);
    assert.notEqual(stale.status, 0);
    assert.match(stale.stderr, /CATALOG_DELETE_SELECTION_CHANGED/);
    assert.equal(sql(container, "SELECT count(*) FROM catalog_current_absence").stdout.trim(), "0");
    sql(container, `CREATE FUNCTION public.test_block_current_tou_delete() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'TEST_BLOCK_CURRENT_TOU_DELETE'; END $$;
      CREATE TRIGGER test_block_current_tou_delete BEFORE DELETE ON public.tou_plan_v3
      FOR EACH ROW EXECUTE FUNCTION public.test_block_current_tou_delete();`);
    const rolledBack = sql(container,
      `SELECT public.catalog_delete_tou_current_exact('${uid(832)}','${preview.fingerprint}','${actor}')`, true);
    assert.notEqual(rolledBack.status, 0);
    assert.match(rolledBack.stderr, /TEST_BLOCK_CURRENT_TOU_DELETE/);
    assert.equal(sql(container, `SELECT status FROM catalog_release WHERE release_id='${uid(832)}'`).stdout.trim(), "PUBLISHED");
    assert.equal(sql(container, "SELECT count(*) FROM catalog_current_absence").stdout.trim(), "0");
    assert.equal(sql(container, "SELECT count(*) FROM catalog_tou_exact_delete_ticket").stdout.trim(), "0");
    sql(container, "DROP TRIGGER test_block_current_tou_delete ON public.tou_plan_v3; DROP FUNCTION public.test_block_current_tou_delete();");
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${uid(861)}','PROXY_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${uid(862)}','${uid(861)}',1,'DRAFT','2026-06-30 16:00+00',now(),'${actor}','3.0.0');
      INSERT INTO proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,
        tou_plan_release_id,currency,energy_unit,tax_included,price_component,data_status)
        VALUES ('${uid(862)}','${uid(801)}','${uid(821)}','${uid(832)}',
          'CNY','CNY/kWh',true,'TOTAL_RETAIL_TOU','TEST');
    `);
    const referencedPreview = JSON.parse(sql(container,
      `SELECT public.catalog_tou_current_delete_preview('${uid(832)}')`).stdout.trim());
    assert.equal(referencedPreview.blocked, true);
    assert.equal(referencedPreview.references.proxyTariffV3, 1);
    const referenced = sql(container,
      `SELECT public.catalog_delete_tou_current_exact('${uid(832)}','${referencedPreview.fingerprint}','${actor}')`, true);
    assert.notEqual(referenced.status, 0);
    assert.match(referenced.stderr, /CATALOG_DELETE_DEPENDENCIES_REQUIRE_ATOMIC_COMPOSITION/);
    sql(container, `DELETE FROM proxy_tariff_v3 WHERE release_id='${uid(862)}';
      DELETE FROM catalog_release WHERE release_id='${uid(862)}';`);
    const direct = sql(container, `SET ROLE yhcpower_runtime;
      INSERT INTO catalog_current_absence(absence_id,category_code,scope_type,business_key,valid_from,deleted_release_id,deleted_by)
      VALUES(gen_random_uuid(),'TOU_PLAN','GLOBAL','{}','2026-06-30 16:00+00',gen_random_uuid(),gen_random_uuid());`, true);
    assert.notEqual(direct.status, 0);
    sql(container, `UPDATE catalog_release SET status='INACTIVE' WHERE release_id='${uid(821)}'`);
    const inactiveAreaPreview = JSON.parse(sql(container,
      `SELECT public.catalog_tou_current_delete_preview('${uid(832)}')`).stdout.trim());
    assert.equal(inactiveAreaPreview.sourcePriceAreaStatus, "INACTIVE");
    assert.equal(inactiveAreaPreview.blocked, false);
    const result = JSON.parse(sql(container,
      `SELECT public.catalog_delete_tou_current_exact('${uid(832)}','${inactiveAreaPreview.fingerprint}','${actor}')`).stdout.trim());
    assert.equal(result.status, "DELETED");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id='${uid(832)}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM tou_plan_v3 WHERE release_id='${uid(832)}'`).stdout.trim(), "0");
    assert.equal(sql(container, "SELECT count(*) FROM catalog_current_absence WHERE category_code='TOU_PLAN'").stdout.trim(), "1");
    assert.equal(sql(container, `SELECT valid_from AT TIME ZONE 'Asia/Shanghai' FROM catalog_current_absence WHERE deleted_release_id='${uid(832)}'`).stdout.trim(), "2026-07-01 00:00:00");
    assert.equal(sql(container, `SELECT valid_to AT TIME ZONE 'Asia/Shanghai' FROM catalog_current_absence WHERE deleted_release_id='${uid(832)}'`).stdout.trim(), "2026-10-01 00:00:00");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id IN ('${uid(831)}','${uid(833)}')`).stdout.trim(), "2");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_object WHERE object_id='${uid(812)}'`).stdout.trim(), "1");
    assert.equal(sql(container, `SELECT count(*) FROM tou_price_area_source WHERE target_price_area_object_id='${uid(802)}'`).stdout.trim(), "1");
  } finally {
    docker(["rm", "--force", "--volumes", container], undefined, true);
  }
});
