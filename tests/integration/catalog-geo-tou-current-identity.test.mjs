import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const migrations = fileURLToPath(new URL("../../database/postgres/migrations/", import.meta.url));
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function docker(args, input, allowFailure = false) {
  const result = spawnSync("docker", args, { encoding: "utf8", input, shell: false });
  if (!allowFailure && result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`);
  return result;
}
function sql(container, statement, allowFailure = false) {
  return docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test",
    "-v", "ON_ERROR_STOP=1", "-qAt"], statement, allowFailure);
}
function sqlAsync(container, statement) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test",
      "-v", "ON_ERROR_STOP=1", "-qAt"], { stdio: ["pipe", "pipe", "pipe"], shell: false });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    child.stdin.end(statement);
  });
}
async function waitForCount(container, predicate) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const value = Number(sql(container, `SELECT count(*) FROM pg_stat_activity
      WHERE datname='catalog_test' AND pid<>pg_backend_pid() AND ${predicate}`).stdout.trim());
    if (value > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`PostgreSQL session barrier was not observed: ${predicate}`);
}
async function publishRace(container, firstRelease, secondRelease, publish) {
  const first = sqlAsync(container, `BEGIN; ${publish(firstRelease)} SELECT pg_sleep(5); COMMIT;`);
  await waitForCount(container, "state='active' AND query LIKE 'SELECT pg_sleep(5)%'");
  const second = sqlAsync(container, `BEGIN; ${publish(secondRelease)} COMMIT;`);
  await waitForCount(container, "wait_event_type='Lock' AND wait_event='advisory'");
  return Promise.all([first, second]);
}
function applyMigration(container, number) {
  const name = readdirSync(migrations).find((item) => item.startsWith(String(number).padStart(6, "0") + "_") && item.endsWith(".up.sql"));
  assert.ok(name, `migration ${number} is missing`);
  sql(container, readFileSync(new URL(name, `file:///${migrations.replaceAll("\\", "/")}/`), "utf8"));
  if (number === 10) sql(container, "ALTER TABLE public.catalog_ui_generation OWNER TO yhcpower_app;");
}

test("formal GEO codes and ordinary TOU month have one current business identity", async () => {
  const container = `yhcpower-current-identity-${randomUUID()}`;
  try {
    docker(["run", "--detach", "--name", container, "--tmpfs", "/var/lib/postgresql/data",
      "-e", `POSTGRES_PASSWORD=${randomBytes(18).toString("hex")}`,
      "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (docker(["exec", container, "pg_isready", "-U", "postgres", "-d", "catalog_test"], undefined, true).status === 0) { ready = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.ok(ready);
    sql(container, "CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;");
    for (let number = 1; number <= 16; number += 1) applyMigration(container, number);
    sql(container, `DO $$ DECLARE item record; BEGIN
      FOR item IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
        EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',item.tablename);
      END LOOP;
    END $$;`);
    for (let number = 17; number <= 21; number += 1) applyMigration(container, number);
    const actor = uid(99);
    const create = (object, release, category, start, payload) => `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES ('${object}','${category}','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES ('${release}','${object}',1,'DRAFT','${start}',now(),'${actor}',
          '${category === "TOU_PLAN" ? "3.0.0" : "1.0.0"}');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES ('${release}','${release}','SYNTHETIC_SOURCE','synthetic://identity-test');
      ${payload};`;
    const publish = (release) => `UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}' WHERE release_id='${release}';`;

    sql(container, create(uid(1), uid(11), "ADMIN_REGION", "2025-01-01 00:00+00",
      `INSERT INTO admin_region VALUES ('${uid(11)}','CN','中国','COUNTRY',NULL,true)`) + publish(uid(11)));
    sql(container, create(uid(2), uid(12), "ADMIN_REGION", "2026-01-01 00:00+00",
      `INSERT INTO admin_region VALUES ('${uid(12)}','CN','重复中国','COUNTRY',NULL,true)`));
    const duplicateRegion = sql(container, publish(uid(12)), true);
    assert.notEqual(duplicateRegion.status, 0);
    assert.match(duplicateRegion.stderr, /CURRENT_FORMAL_VALUE_CONFLICT/);
    sql(container, `INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(18)}','${uid(1)}',2,'DRAFT','2025-01-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES ('${uid(18)}','${uid(18)}','SYNTHETIC_SOURCE','synthetic://identity-test');
      INSERT INTO admin_region VALUES ('${uid(18)}','CN','中国二次发布','COUNTRY',NULL,true);`);
    const sameObjectSameStart = sql(container, publish(uid(18)), true);
    assert.notEqual(sameObjectSameStart.status, 0);
    assert.match(sameObjectSameStart.stderr, /CURRENT_FORMAL_VALUE_CONFLICT/);
    sql(container, `INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES ('${uid(19)}','${uid(1)}',3,'DRAFT','2026-01-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
      VALUES ('${uid(19)}','${uid(19)}','SYNTHETIC_SOURCE','synthetic://identity-test');
      INSERT INTO admin_region VALUES ('${uid(19)}','CN','中国新版','COUNTRY',NULL,true);` + publish(uid(19)));
    const staleSnapshot = sql(container,
      `BEGIN; SET TRANSACTION ISOLATION LEVEL REPEATABLE READ; ${publish(uid(12))} COMMIT;`, true);
    assert.notEqual(staleSnapshot.status, 0);
    assert.match(staleSnapshot.stderr, /CATALOG_PUBLICATION_REQUIRES_READ_COMMITTED/);
    sql(container, create(uid(23), uid(33), "GRID_AREA", "2026-01-01 00:00+00",
      `INSERT INTO grid_area VALUES ('${uid(33)}','GRID_TEST','测试电网')`));
    const unaffectedCategory = sql(container,
      `BEGIN; SET TRANSACTION ISOLATION LEVEL REPEATABLE READ; ${publish(uid(33))} COMMIT;`);
    assert.equal(unaffectedCategory.status, 0);

    sql(container, create(uid(3), uid(13), "PRICE_AREA", "2025-01-01 00:00+00",
      `INSERT INTO price_area VALUES ('${uid(13)}','PA_GD','广东')`) + publish(uid(13)));
    sql(container, create(uid(4), uid(14), "PRICE_AREA", "2026-01-01 00:00+00",
      `INSERT INTO price_area VALUES ('${uid(14)}','PA_GD','重复广东')`));
    const duplicateArea = sql(container, publish(uid(14)), true);
    assert.notEqual(duplicateArea.status, 0);
    assert.match(duplicateArea.stderr, /CURRENT_FORMAL_VALUE_CONFLICT/);

    const touPayload = (release, type) => `INSERT INTO tou_plan_v3(release_id,price_area_object_id,price_area_release_id,display_name,
      applicable_cities,applicable_user_categories,applicable_user_types)
      VALUES ('${release}','${uid(3)}','${uid(13)}','广东',ARRAY['ALL'],ARRAY['工商业用电'],ARRAY['${type}'])`;
    sql(container, create(uid(5), uid(15), "TOU_PLAN", "2026-07-01 00:00+00", touPayload(uid(15), "单一制")) + publish(uid(15)));
    sql(container, create(uid(6), uid(16), "TOU_PLAN", "2026-07-15 00:00+00", touPayload(uid(16), "两部制")));
    const duplicateTou = sql(container, publish(uid(16)), true);
    assert.notEqual(duplicateTou.status, 0);
    assert.match(duplicateTou.stderr, /CURRENT_FORMAL_VALUE_CONFLICT/);
    sql(container, create(uid(7), uid(17), "TOU_PLAN", "2026-08-01 00:00+00", touPayload(uid(17), "两部制")) + publish(uid(17)));

    sql(container, create(uid(21), uid(31), "ADMIN_REGION", "2026-01-01 00:00+00",
      `INSERT INTO admin_region VALUES ('${uid(31)}','CN_CONCURRENT','区域 A','COUNTRY',NULL,true)`));
    sql(container, create(uid(22), uid(32), "ADMIN_REGION", "2026-01-01 00:00+00",
      `INSERT INTO admin_region VALUES ('${uid(32)}','CN_CONCURRENT','区域 B','COUNTRY',NULL,true)`));
    const regionRace = await publishRace(container, uid(31), uid(32), publish);
    assert.equal(regionRace.filter((result) => result.status === 0).length, 1, JSON.stringify(regionRace));
    assert.match(regionRace.find((result) => result.status !== 0).stderr, /CURRENT_FORMAL_VALUE_CONFLICT/);
    assert.equal(sql(container, `SELECT count(*) FROM admin_region a JOIN catalog_release r USING(release_id)
      WHERE a.region_code='CN_CONCURRENT' AND r.status='PUBLISHED'`).stdout.trim(), "1");

    sql(container, create(uid(25), uid(35), "TOU_PLAN", "2026-09-01 00:00+00", touPayload(uid(35), "单一制")));
    sql(container, create(uid(26), uid(36), "TOU_PLAN", "2026-09-15 00:00+00", touPayload(uid(36), "两部制")));
    const touRace = await publishRace(container, uid(35), uid(36), publish);
    assert.equal(touRace.filter((result) => result.status === 0).length, 1, JSON.stringify(touRace));
    assert.match(touRace.find((result) => result.status !== 0).stderr, /CURRENT_FORMAL_VALUE_CONFLICT/);
    assert.equal(sql(container, `SELECT count(*) FROM tou_plan_v3 t JOIN catalog_release r USING(release_id)
      WHERE t.price_area_object_id='${uid(3)}' AND date_trunc('month',r.valid_from AT TIME ZONE 'Asia/Shanghai')='2026-09-01'
        AND r.status='PUBLISHED'`).stdout.trim(), "1");
  } finally {
    docker(["rm", "-f", container], undefined, true);
  }
});
