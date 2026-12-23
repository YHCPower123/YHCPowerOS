import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const migrations = fileURLToPath(new URL("../../database/postgres/migrations/", import.meta.url));
const source = fileURLToPath(new URL("../../services/platform-api/src/", import.meta.url));
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function docker(args, input, allowFailure = false) {
  const result = spawnSync("docker", args, { cwd: root, encoding: "utf8", input, shell: false });
  if (!allowFailure && result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`);
  return result;
}

function sql(container, statement, allowFailure = false) {
  return docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test",
    "-v", "ON_ERROR_STOP=1", "-qAt"], statement, allowFailure);
}

test("a stopped V22 month is STOPPED while another month remains published", async () => {
  const container = `yhcpower-proxy-year-stop-${randomUUID()}`;
  const password = randomBytes(18).toString("hex");
  try {
    docker(["run", "--detach", "--name", container, "--tmpfs", "/var/lib/postgresql/data",
      "--publish", "127.0.0.1::5432", "-e", `POSTGRES_PASSWORD=${password}`,
      "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (sql(container, "SELECT 1", true).status === 0) { ready = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.ok(ready, "temporary PostgreSQL did not become ready");
    sql(container, "CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;");
    for (let number = 1; number <= 36; number += 1) {
      const prefix = `${String(number).padStart(6, "0")}_`;
      const name = readdirSync(migrations).find((item) => item.startsWith(prefix) && item.endsWith(".up.sql"));
      assert.ok(name, `migration ${number} is missing`);
      sql(container, readFileSync(new URL(name, `file:///${migrations.replaceAll("\\", "/")}/`), "utf8"));
      if (number === 10) sql(container, "ALTER TABLE public.catalog_ui_generation OWNER TO yhcpower_app;");
      if (number === 16) sql(container, `DO $$ DECLARE item record; BEGIN
        FOR item IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
          EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',item.tablename);
        END LOOP; END $$;`);
    }
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
        ('${uid(1)}','PRICE_AREA','GLOBAL',now(),'${uid(900)}'),
        ('${uid(2)}','PROXY_TARIFF','GLOBAL',now(),'${uid(900)}'),
        ('${uid(3)}','PROXY_TARIFF','GLOBAL',now(),'${uid(900)}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES
        ('${uid(101)}','${uid(1)}',1,'DRAFT','2026-01-01 00:00+08',now(),'${uid(900)}','1.0.0'),
        ('${uid(102)}','${uid(2)}',1,'DRAFT','2026-06-01 00:00+08',now(),'${uid(900)}','3.0.0'),
        ('${uid(103)}','${uid(3)}',1,'DRAFT','2026-07-01 00:00+08',now(),'${uid(900)}','3.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES
        ('${uid(201)}','${uid(101)}','TEST_SOURCE','synthetic://area'),
        ('${uid(202)}','${uid(102)}','APPROVED_V22_WORKBOOK_ROW','synthetic://june'),
        ('${uid(203)}','${uid(103)}','APPROVED_V22_WORKBOOK_ROW','synthetic://july');
      INSERT INTO price_area(release_id,price_area_code,display_name)
        VALUES ('${uid(101)}','YEAR_TEST','年度价区');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${uid(900)}'
        WHERE release_id='${uid(101)}';
      INSERT INTO catalog_price_area_country(price_area_object_id,country_code)
        VALUES ('${uid(1)}','CN');
      INSERT INTO proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,
        user_category,user_type,billing_mode,voltage_level,billing_period,
        currency,energy_unit,tax_included) VALUES
        ('${uid(102)}','${uid(1)}','${uid(101)}','工商业用电','常规代理购电','单一制','10千伏','2026-06','CNY','CNY/kWh',true),
        ('${uid(103)}','${uid(1)}','${uid(101)}','工商业用电','常规代理购电','单一制','10千伏','2026-07','CNY','CNY/kWh',true);
      INSERT INTO proxy_tariff_v22_detail(release_id,source_price_area_name,province_code,
        agency_price_cny_kwh,workbook_sha256,sheet_row,source_locator) VALUES
        ('${uid(102)}','年度价区','CN_P_44',0.31,repeat('a',64),2,'synthetic://june'),
        ('${uid(103)}','年度价区','CN_P_44',0.29,repeat('a',64),3,'synthetic://july');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${uid(900)}'
        WHERE release_id IN ('${uid(102)}','${uid(103)}');
      UPDATE catalog_release SET status='INACTIVE' WHERE release_id='${uid(102)}';
    `);
    const port = docker(["port", container, "5432/tcp"]).stdout.trim().split(":").at(-1);
    const result = spawnSync("python", ["-c", `
import asyncio
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService
import os

async def check():
    service = CatalogService(PostgresCatalogRepository(os.environ["TEST_DATABASE_URL"]))
    june = await service.select_price_area_effective("proxy-tariffs", "${uid(1)}", "2026-06",
        user_category="工商业用电", user_type="常规代理购电",
        billing_mode="单一制", voltage_level="10千伏")
    assert (june["status"], june["record"]) == ("STOPPED", None), june
    july = await service.select_price_area_effective("proxy-tariffs", "${uid(1)}", "2026-07",
        user_category="工商业用电", user_type="常规代理购电",
        billing_mode="单一制", voltage_level="10千伏")
    assert july["status"] == "RESOLVED" and july["record"]["release"]["releaseId"] == "${uid(103)}", july
    year = await service.list_published_tariff_year("${uid(1)}", 2026)
    assert [(item["data"]["billingPeriod"], item["release"]["releaseId"])
            for item in year["items"]] == [("2026-07", "${uid(103)}")], year

asyncio.run(check())
print("STOPPED_MONTH_NO_OLD_VALUE")
`], { cwd: root, encoding: "utf8", shell: false,
      env: { ...process.env, PYTHONPATH: source,
        TEST_DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/catalog_test` } });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /STOPPED_MONTH_NO_OLD_VALUE/);
  } finally {
    docker(["rm", "--force", "--volumes", container], undefined, true);
  }
});
