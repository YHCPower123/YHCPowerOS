import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const files = [
  "000001_catalog_core_initial.up.sql", "000002_geo_grid_initial.up.sql",
  "000003_tou_period_initial.up.sql", "000004_proxy_tariff_initial.up.sql",
  "000004_proxy_tariff_initial.down.sql", "000003_tou_period_initial.down.sql",
].map((name) => new URL(`../../database/postgres/migrations/${name}`, import.meta.url));
const probeUrl = new URL("./backend_catalog_api_probe.py", import.meta.url);
const generationMigration = new URL("../../database/postgres/migrations/000010_catalog_ui_generation.up.sql", import.meta.url);
function docker(args, input, allowFailure = false) {
  const result = spawnSync("docker", args, { cwd: root, encoding: "utf8", input, shell: false });
  if (!allowFailure && result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`);
  return result;
}
function sql(name, source, allowFailure = false) { return docker(["exec", "-i", name, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"], source, allowFailure); }
async function ready(name) {
  for (let i = 0; i < 30; i += 1) {
    if (docker(["exec", name, "pg_isready", "-U", "postgres", "-d", "catalog_test"], undefined, true).status === 0) return;
    await wait(500);
  }
  throw new Error("PostgreSQL readiness timeout");
}
async function apiReady(name) {
  for (let i = 0; i < 40; i += 1) {
    const result = docker(["exec", name, "python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health/live', timeout=2).read()"], undefined, true);
    if (result.status === 0) return;
    await wait(500);
  }
  throw new Error(`Platform API readiness timeout:\n${docker(["logs", name], undefined, true).stdout}`);
}
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function catalogSql(objectId, releaseId, category, actor) {
  return `INSERT INTO catalog_object VALUES ('${uuid(objectId)}','${category}','GLOBAL',NULL,now(),'${uuid(actor)}');
  INSERT INTO catalog_release VALUES ('${uuid(releaseId)}','${uuid(objectId)}',1,'DRAFT','2026-01-01T00:00:00Z',NULL,now(),'${uuid(actor)}',NULL,NULL,'1.0.0');
  INSERT INTO catalog_release_source VALUES ('${uuid(releaseId + 1000)}','${uuid(releaseId)}','SYNTHETIC_SOURCE','synthetic://${releaseId}',NULL,NULL);`;
}

test("TOU and proxy tariff migrations enforce typed release references and reversible upgrades", async () => {
  for (const file of files) assert.ok(existsSync(file), `missing migration: ${fileURLToPath(file)}`);
  const name = `yhcpower-m25-${randomUUID()}`;
  try {
    docker(["run", "--detach", "--name", name, "--tmpfs", "/var/lib/postgresql/data", "-e", `POSTGRES_PASSWORD=${randomBytes(18).toString("hex")}`, "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    await ready(name);
    const mounts = JSON.parse(docker(["inspect", "--format", "{{json .Mounts}}", name]).stdout.trim());
    assert.equal(mounts.some((item) => item.Type === "volume"), false);
    for (const file of files.slice(0, 4)) sql(name, readFileSync(file, "utf8"));
    assert.equal(sql(name, "SELECT string_agg(version,',' ORDER BY version) FROM schema_migration;").stdout.trim(), "000001_catalog_core_initial,000002_geo_grid_initial,000003_tou_period_initial,000004_proxy_tariff_initial");
    sql(name, catalogSql(1, 101, "ADMIN_REGION", 900) + catalogSql(2, 102, "TOU_PLAN", 900) + catalogSql(3, 103, "PROXY_TARIFF", 900));
    sql(name, `INSERT INTO admin_region VALUES ('${uuid(101)}','REGION_SYNTHETIC','Synthetic','COUNTRY',NULL,true);`);
    sql(name, `UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${uuid(900)}' WHERE release_id='${uuid(101)}';`);
    sql(name, `INSERT INTO tou_plan VALUES ('${uuid(102)}','${uuid(101)}',NULL,'Synthetic TOU','INDUSTRIAL_GENERAL','VOLTAGE_SYNTHETIC'); INSERT INTO tou_period VALUES ('${uuid(102)}',1,'ALL_DAYS',0,720,'VALLEY',1),('${uuid(102)}',1,'ALL_DAYS',720,1440,'PEAK',2);`);
    sql(name, `INSERT INTO proxy_tariff VALUES ('${uuid(103)}','${uuid(101)}',NULL,'INDUSTRIAL_GENERAL','VOLTAGE_SYNTHETIC','2026-01','${uuid(102)}','CNY','CNY/kWh',true); INSERT INTO proxy_tariff_rate VALUES ('${uuid(103)}','VALLEY',0.1),('${uuid(103)}','PEAK',0.2);`);
    assert.notEqual(sql(name, `INSERT INTO tou_period VALUES ('${uuid(102)}',1,'ALL_DAYS',1380,60,'VALLEY',3);`, true).status, 0);
    sql(name, `INSERT INTO tou_period VALUES ('${uuid(102)}',1,'ALL_DAYS',600,800,'FLAT',3);`);
    assert.notEqual(sql(name, `UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${uuid(900)}' WHERE release_id='${uuid(102)}';`, true).status, 0);
    sql(name, `DELETE FROM tou_period WHERE release_id='${uuid(102)}' AND period_order=3;`);
    assert.notEqual(sql(name, `INSERT INTO proxy_tariff_rate VALUES ('${uuid(103)}','PEAK',0.3);`, true).status, 0);
    sql(name, `INSERT INTO catalog_object VALUES ('${uuid(4)}','ADMIN_REGION','OEM','${uuid(777)}',now(),'${uuid(900)}');
      INSERT INTO catalog_release VALUES ('${uuid(104)}','${uuid(4)}',1,'DRAFT','2026-01-01T00:00:00Z',NULL,now(),'${uuid(900)}',NULL,NULL,'1.0.0');
      INSERT INTO catalog_release_source VALUES ('${uuid(1104)}','${uuid(104)}','SYNTHETIC_SOURCE','synthetic://104',NULL,NULL);
      INSERT INTO admin_region VALUES ('${uuid(104)}','OEM_REGION_SYNTHETIC','OEM Synthetic','COUNTRY',NULL,true);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${uuid(900)}' WHERE release_id='${uuid(104)}';
      ${catalogSql(5, 105, "TOU_PLAN", 900)}
      INSERT INTO tou_plan VALUES ('${uuid(105)}','${uuid(104)}',NULL,'Cross scope TOU','INDUSTRIAL_GENERAL','VOLTAGE_SYNTHETIC');
      INSERT INTO tou_period VALUES ('${uuid(105)}',1,'ALL_DAYS',0,1440,'FLAT',1);`);
    assert.notEqual(sql(name, `UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${uuid(900)}' WHERE release_id='${uuid(105)}';`, true).status, 0);
    assert.notEqual(sql(name, readFileSync(files[4], "utf8"), true).status, 0);
    sql(name, "TRUNCATE catalog_object CASCADE;");
    sql(name, readFileSync(files[4], "utf8")); sql(name, readFileSync(files[5], "utf8"));
    assert.equal(sql(name, "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename IN ('tou_plan','tou_period','proxy_tariff','proxy_tariff_rate');").stdout.trim(), "0");
    sql(name, readFileSync(files[2], "utf8")); sql(name, readFileSync(files[3], "utf8"));
  } finally {
    docker(["rm", "--force", "--volumes", name], undefined, true);
  }
});

test("backend catalog API persists GEO, TOU and tariff releases without host ports or volumes", async () => {
  assert.ok(existsSync(probeUrl), `missing API probe: ${fileURLToPath(probeUrl)}`);
  assert.ok(existsSync(generationMigration), `missing migration: ${fileURLToPath(generationMigration)}`);
  const suffix = randomUUID();
  const network = `yhcpower-m25-net-${suffix}`;
  const postgres = `yhcpower-m25-pg-${suffix}`;
  const api = `yhcpower-m25-api-${suffix}`;
  const image = `yhcpower-m25-api:${suffix}`;
  const password = randomBytes(18).toString("hex");
  try {
    docker(["network", "create", network]);
    docker(["run", "--detach", "--name", postgres, "--network", network, "--network-alias", "postgres", "--tmpfs", "/var/lib/postgresql/data", "-e", `POSTGRES_PASSWORD=${password}`, "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    await ready(postgres);
    for (const file of files.slice(0, 4)) sql(postgres, readFileSync(file, "utf8"));
    sql(postgres, "CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;");
    sql(postgres, readFileSync(generationMigration, "utf8"));
    sql(postgres, "ALTER TABLE public.catalog_ui_generation OWNER TO yhcpower_app;");
    docker(["build", "--tag", image, "--file", "services/platform-api/Dockerfile", "."]);
    docker(["run", "--detach", "--name", api, "--network", network, "-e", "YHCPOWER_ENVIRONMENT=dev", "-e", "YHCPOWER_VERSION_MANIFEST=/tmp/not-used.json", "-e", `DATABASE_URL=postgresql://postgres:${password}@postgres/catalog_test`, image]);
    await apiReady(api);
    docker(["cp", fileURLToPath(probeUrl), `${api}:/tmp/backend_catalog_api_probe.py`]);
    const result = docker(["exec", api, "python", "/tmp/backend_catalog_api_probe.py"], undefined, true);
    if (result.status !== 0) {
      const logs = docker(["logs", api], undefined, true);
      throw new Error(`API probe failed:\n${result.stdout}\n${result.stderr}\nAPI logs:\n${logs.stdout}\n${logs.stderr}`);
    }
    const payload = JSON.parse(result.stdout.trim());
    assert.equal(payload.status, "ok");
    const mounts = JSON.parse(docker(["inspect", "--format", "{{json .Mounts}}", postgres]).stdout.trim());
    assert.equal(mounts.some((item) => item.Type === "volume"), false);
    const ports = JSON.parse(docker(["inspect", "--format", "{{json .NetworkSettings.Ports}}", postgres]).stdout.trim());
    assert.deepEqual(ports, { "5432/tcp": null });
  } finally {
    docker(["rm", "--force", "--volumes", api, postgres], undefined, true);
    docker(["network", "rm", network], undefined, true);
    docker(["image", "rm", "--force", image], undefined, true);
  }
});
