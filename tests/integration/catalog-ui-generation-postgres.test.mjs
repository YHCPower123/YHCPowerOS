import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const up = new URL("../../database/postgres/migrations/000010_catalog_ui_generation.up.sql", import.meta.url);
const down = new URL("../../database/postgres/migrations/000010_catalog_ui_generation.down.sql", import.meta.url);

function docker(args, input, allowFailure = false) {
  const result = spawnSync("docker", args, { cwd: root, encoding: "utf8", input, shell: false });
  if (!allowFailure && result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`);
  return result;
}
function sql(name, source, allowFailure = false) {
  return docker(["exec", "-i", name, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"], source, allowFailure);
}
async function ready(name) {
  let consecutiveSuccesses = 0;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const probe = docker(
      ["exec", name, "psql", "-U", "postgres", "-d", "catalog_test", "-qAt", "-c", "SELECT 1"],
      undefined,
      true,
    );
    consecutiveSuccesses = probe.status === 0 ? consecutiveSuccesses + 1 : 0;
    if (consecutiveSuccesses === 2) return;
    await wait(500);
  }
  throw new Error("PostgreSQL readiness timeout");
}

test("catalog UI generation is fixed-size, transactional, and runtime-role safe", async () => {
  assert.ok(existsSync(up), `missing migration: ${fileURLToPath(up)}`);
  assert.ok(existsSync(down), `missing migration: ${fileURLToPath(down)}`);
  const name = `yhcpower-ui-generation-${randomUUID()}`;
  const password = randomBytes(18).toString("hex");
  try {
    docker(["run", "--detach", "--name", name, "--tmpfs", "/var/lib/postgresql/data", "-e", `POSTGRES_PASSWORD=${password}`, "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    await ready(name);
    sql(name, `
      CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      GRANT USAGE,CREATE ON SCHEMA public TO yhcpower_app;
      CREATE TABLE public.schema_migration(version text PRIMARY KEY);
      ALTER TABLE public.schema_migration OWNER TO yhcpower_app;
    `);
    sql(name, `SET ROLE yhcpower_app;\n${readFileSync(up, "utf8")}`);
    assert.equal(sql(name, "SELECT string_agg(catalog_type||':'||generation,',' ORDER BY catalog_type) FROM public.catalog_ui_generation;").stdout.trim(), "geo-grid:1,proxy-tariffs:1,tou-plans:1");

    const unknown = sql(name, "SET ROLE yhcpower_runtime; SELECT * FROM public.bump_catalog_ui_generation(ARRAY['unknown']);", true);
    assert.notEqual(unknown.status, 0);
    assert.match(`${unknown.stdout}\n${unknown.stderr}`, /CATALOG_UI_GENERATION_TYPE_INVALID/);
    sql(name, "BEGIN; SET ROLE yhcpower_runtime; SELECT * FROM public.bump_catalog_ui_generation(ARRAY['tou-plans','geo-grid','tou-plans']); ROLLBACK;");
    assert.equal(sql(name, "SELECT sum(generation) FROM public.catalog_ui_generation;").stdout.trim(), "3");
    sql(name, "SET ROLE yhcpower_runtime; SELECT * FROM public.bump_catalog_ui_generation(ARRAY['tou-plans','geo-grid','tou-plans']);");
    assert.equal(sql(name, "SELECT string_agg(catalog_type||':'||generation,',' ORDER BY catalog_type) FROM public.catalog_ui_generation;").stdout.trim(), "geo-grid:2,proxy-tariffs:1,tou-plans:2");

    for (const statement of [
      "INSERT INTO public.catalog_ui_generation VALUES('fourth',1,now())",
      "UPDATE public.catalog_ui_generation SET generation=99",
      "DELETE FROM public.catalog_ui_generation",
      "CREATE TABLE public.runtime_forbidden(id integer)",
    ]) assert.notEqual(sql(name, `SET ROLE yhcpower_runtime; ${statement};`, true).status, 0, statement);

    sql(name, `
      SET ROLE yhcpower_runtime;
      CREATE TEMP TABLE catalog_ui_generation(catalog_type text PRIMARY KEY,generation bigint,source_updated_at timestamptz);
      INSERT INTO catalog_ui_generation VALUES('geo-grid',900,now());
      SELECT * FROM public.bump_catalog_ui_generation(ARRAY['geo-grid']);
    `);
    assert.equal(sql(name, "SELECT generation FROM public.catalog_ui_generation WHERE catalog_type='geo-grid';").stdout.trim(), "3");

    const beforeFiles = Number(docker(["exec", name, "sh", "-c", "find /var/lib/postgresql/data -type f | wc -l"]).stdout.trim());
    sql(name, "SET ROLE yhcpower_runtime; DO $body$ BEGIN FOR i IN 1..1000 LOOP PERFORM public.bump_catalog_ui_generation(ARRAY['geo-grid','tou-plans','proxy-tariffs']); END LOOP; END $body$;");
    sql(name, "VACUUM (ANALYZE) public.catalog_ui_generation;");
    const bounded = sql(name, "SELECT count(*),pg_total_relation_size('public.catalog_ui_generation'),COALESCE((SELECT n_dead_tup FROM pg_stat_user_tables WHERE relname='catalog_ui_generation'),0) FROM public.catalog_ui_generation;").stdout.trim().split("|").map(Number);
    const afterFiles = Number(docker(["exec", name, "sh", "-c", "find /var/lib/postgresql/data -type f | wc -l"]).stdout.trim());
    assert.equal(bounded[0], 3);
    assert.ok(bounded[1] <= 1024 * 1024, `relation grew to ${bounded[1]} bytes`);
    assert.equal(bounded[2], 0);
    assert.ok(afterFiles - beforeFiles < 20, `unexpected persistent file growth: ${beforeFiles} -> ${afterFiles}`);

    sql(name, `SET ROLE yhcpower_app;\n${readFileSync(down, "utf8")}`);
    assert.equal(sql(name, "SELECT to_regclass('public.catalog_ui_generation') IS NULL AND to_regprocedure('public.bump_catalog_ui_generation(text[])') IS NULL;").stdout.trim(), "t");
  } finally {
    docker(["rm", "--force", "--volumes", name], undefined, true);
  }
});
