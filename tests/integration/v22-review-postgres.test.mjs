import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const source = fileURLToPath(new URL("../../services/platform-api/src", import.meta.url));
function docker(args, input, allowFailure = false) {
  const result = spawnSync("docker", args, { cwd: root, encoding: "utf8", input, shell: false });
  if (!allowFailure && result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`);
  return result;
}
function sql(container, text) {
  return docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"], text);
}
async function ready(container) {
  for (let index = 0; index < 30; index += 1) {
    if (docker(["exec", container, "pg_isready", "-U", "postgres", "-d", "catalog_test"], undefined, true).status === 0) return;
    await wait(500);
  }
  throw new Error("Disposable V22 PostgreSQL did not become ready");
}
const uid = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

test("V22 draft/save/publish is transactional against disposable PostgreSQL", async () => {
  const container = `yhcpower-v22-review-${randomUUID()}`;
  const password = randomBytes(18).toString("hex");
  try {
    docker(["run", "--detach", "--name", container, "--tmpfs", "/var/lib/postgresql/data", "-p", "127.0.0.1::5432",
      "-e", `POSTGRES_PASSWORD=${password}`, "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    await ready(container);
    sql(container, "CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;");
    for (let number = 1; number <= 16; number += 1) {
      const file = fileURLToPath(new URL(`../../database/postgres/migrations/${String(number).padStart(6, "0")}_${[
        "catalog_core_initial", "geo_grid_initial", "tou_period_initial", "proxy_tariff_initial",
        "catalog_import_review", "catalog_import_review_draft", "catalog_review_publication", "catalog_review_empty_values",
        "admin_region_hierarchy_publication", "catalog_ui_generation", "actual_price_area", "proxy_tariff_v5_decisions",
        "proxy_tariff_v3_signed_rate", "proxy_tariff_v22_detail", "proxy_tariff_v22_revisions",
        "proxy_tariff_v22_immutable_payload",
      ][number - 1]}.up.sql`, import.meta.url));
      sql(container, readFileSync(file, "utf8"));
      if (number === 10) sql(container, "ALTER TABLE public.catalog_ui_generation OWNER TO yhcpower_app;");
    }
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
        ('${uid(1)}','PRICE_AREA','GLOBAL',now(),'${uid(9)}'),
        ('${uid(3)}','PROXY_TARIFF','GLOBAL',now(),'${uid(9)}'),
        ('${uid(5)}','PRICE_AREA','GLOBAL',now(),'${uid(9)}'),
        ('${uid(7)}','PROXY_TARIFF','GLOBAL',now(),'${uid(9)}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES
        ('${uid(2)}','${uid(1)}',1,'DRAFT','2022-12-31 16:00:00+00',now(),'${uid(9)}','1.0.0'),
        ('${uid(4)}','${uid(3)}',1,'DRAFT','2025-12-31 16:00:00+00',now(),'${uid(9)}','3.0.0'),
        ('${uid(6)}','${uid(5)}',1,'DRAFT','2022-12-31 16:00:00+00',now(),'${uid(9)}','1.0.0'),
        ('${uid(8)}','${uid(7)}',1,'DRAFT','2025-12-31 16:00:00+00',now(),'${uid(9)}','3.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator,source_version,sha256) VALUES
        ('${uid(12)}','${uid(2)}','TEST_SOURCE','synthetic://area','test','${"a".repeat(64)}'),
        ('${uid(14)}','${uid(4)}','APPROVED_V22_WORKBOOK_ROW','synthetic://v22-row','V22','${"b".repeat(64)}'),
        ('${uid(16)}','${uid(6)}','TEST_SOURCE','synthetic://area-2','test','${"a".repeat(64)}'),
        ('${uid(18)}','${uid(8)}','APPROVED_V22_WORKBOOK_ROW','synthetic://v22-row-2','V22','${"b".repeat(64)}');
      INSERT INTO price_area(release_id,price_area_code,display_name) VALUES
        ('${uid(2)}','SHENSHAN','深汕特别合作区'),('${uid(6)}','BEIJING','北京市');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${uid(9)}' WHERE release_id IN ('${uid(2)}','${uid(6)}');
      INSERT INTO proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,user_category,user_type,
        voltage_level,billing_mode,billing_period,currency,energy_unit,tax_included,price_component,data_status)
      VALUES
        ('${uid(4)}','${uid(1)}','${uid(2)}','一般工商业用电','常规代理购电','不满1千伏','单一制',
          '2026-08','CNY','CNY/kWh',true,'TOTAL_RETAIL_TOU','V22_APPROVED'),
        ('${uid(8)}','${uid(5)}','${uid(6)}','一般工商业用电','常规代理购电','不满1千伏','单一制',
          '2026-08','CNY','CNY/kWh',true,'TOTAL_RETAIL_TOU','V22_APPROVED');
      INSERT INTO proxy_tariff_rate_v3(release_id,tier_code,energy_price) VALUES
        ('${uid(4)}','PEAK',0.6),('${uid(4)}','FLAT',0.3),('${uid(4)}','VALLEY',0);
      INSERT INTO proxy_tariff_component_v3(release_id,component_code,energy_price) VALUES
        ('${uid(4)}','LINE_LOSS_FEE',-0.01);
      INSERT INTO proxy_tariff_v22_detail(release_id,source_price_area_name,province_code,agency_price_cny_kwh,
        workbook_sha256,sheet_row,source_locator) VALUES
        ('${uid(4)}','深汕特别合作区','CN_P_44',0.2,'${"b".repeat(64)}',42,'synthetic://v22-row'),
        ('${uid(8)}','北京市','CN_P_11',0.4,'${"b".repeat(64)}',43,'synthetic://v22-row-2');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${uid(9)}' WHERE release_id IN ('${uid(4)}','${uid(8)}');
    `);
    const port = docker(["port", container, "5432/tcp"]).stdout.trim().match(/:(\d+)$/)?.[1];
    assert.ok(port, "PostgreSQL port was not exposed");
    const result = spawnSync("python", ["-m", "pytest", "services/platform-api/tests/test_v22_review.py::test_v22_revision_draft_save_publish_preserves_original_release", "-q"],
      { cwd: root, encoding: "utf8", shell: false, env: { ...process.env, PYTHONPATH: source,
        YHCPOWER_V22_REVIEW_TEST_DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/catalog_test` } });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  } finally {
    docker(["rm", "--force", "--volumes", container], undefined, true);
  }
});
