import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("local dev delete bootstrap grants only the guarded TOU preview and stop entrypoints", () => {
  const script = readFileSync(new URL("../../deploy/postgres/bootstrap-local-catalog-delete-role.sh", import.meta.url), "utf8");
  assert.match(script, /test "\$\{YHCPOWER_ENVIRONMENT:-\}" = dev/);
  assert.match(script, /test "\$\{PGDATABASE:-\}" = yhcpower_rebuild_dev/);
  for (const signature of [
    "catalog_tou_current_delete_preview(uuid)",
    "catalog_delete_tou_current_exact(uuid,text,uuid)",
    "catalog_tou_monthly_stop_preview(uuid,text)",
    "catalog_stop_tou_monthly(uuid,text,text,uuid)",
  ]) {
    assert.ok(script.includes(`GRANT EXECUTE ON FUNCTION public.${signature}\n  TO yhcpower_local_catalog_delete;`), signature);
  }
});
