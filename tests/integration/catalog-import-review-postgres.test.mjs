import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const migrationNames = [
  "000001_catalog_core_initial.up.sql",
  "000005_catalog_import_review.up.sql",
  "000006_catalog_import_review_draft.up.sql",
  "000006_catalog_import_review_draft.down.sql",
];
const files = migrationNames.map((name) => new URL(`../../database/postgres/migrations/${name}`, import.meta.url));
const generationMigration = new URL("../../database/postgres/migrations/000010_catalog_ui_generation.up.sql", import.meta.url);
const allReviewUpMigrations = [
  "000001_catalog_core_initial.up.sql", "000002_geo_grid_initial.up.sql", "000003_tou_period_initial.up.sql",
  "000004_proxy_tariff_initial.up.sql", "000005_catalog_import_review.up.sql", "000006_catalog_import_review_draft.up.sql",
  "000007_catalog_review_publication.up.sql", "000008_catalog_review_empty_values.up.sql",
  "000009_admin_region_hierarchy_publication.up.sql",
].map((name) => new URL(`../../database/postgres/migrations/${name}`, import.meta.url));

function docker(args, input, allowFailure = false) {
  const result = spawnSync("docker", args, { cwd: root, encoding: "utf8", input, shell: false });
  if (!allowFailure && result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`);
  return result;
}

function sql(name, source, allowFailure = false) {
  return docker(
    ["exec", "-i", name, "psql", "-U", "postgres", "-d", "catalog_test", "-v", "ON_ERROR_STOP=1", "-qAt"],
    source,
    allowFailure,
  );
}

async function ready(name) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (docker(["exec", name, "pg_isready", "-U", "postgres", "-d", "catalog_test"], undefined, true).status === 0) return;
    await wait(500);
  }
  throw new Error("PostgreSQL readiness timeout");
}

const uid = (value) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;

test("catalog review draft migration is append-only, guarded, and reversible", async () => {
  for (const file of files) assert.ok(existsSync(file), `missing migration: ${fileURLToPath(file)}`);
  const name = `yhcpower-review-draft-${randomUUID()}`;
  try {
    docker([
      "run", "--detach", "--name", name, "--tmpfs", "/var/lib/postgresql/data",
      "-e", `POSTGRES_PASSWORD=${randomBytes(18).toString("hex")}`,
      "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine",
    ]);
    await ready(name);
    for (const file of files.slice(0, 3)) sql(name, readFileSync(file, "utf8"));

    assert.equal(
      sql(name, "SELECT string_agg(version,',' ORDER BY version) FROM schema_migration;").stdout.trim(),
      "000001_catalog_core_initial,000005_catalog_import_review,000006_catalog_import_review_draft",
    );
    assert.equal(
      sql(name, "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename IN ('catalog_import_review_draft','catalog_import_review_draft_event');").stdout.trim(),
      "2",
    );

    sql(name, `
      INSERT INTO catalog_import_batch (
        batch_id, source_manifest_sha256, importer_version, request_digest, status, summary_json,
        created_at, created_by, applied_at, applied_by
      ) VALUES ('${uid(1)}','${"a".repeat(64)}','test-v1','${"b".repeat(64)}','APPLIED','{}',now(),'${uid(9)}',now(),'${uid(9)}');
      INSERT INTO catalog_import_candidate (
        candidate_id, batch_id, target_catalog_type, target_category_code, source_asset_id, source_locator,
        source_version, source_sha256, source_record_key, province_code, classification, raw_payload,
        blocker_codes, issues_json, created_at, created_by
      ) VALUES (
        '${uid(2)}','${uid(1)}','tou-plans','TOU_PLAN','national-source','file:///national.json','2026.09',
        '${"c".repeat(64)}','TOU:44:ALL','44','PENDING_REVIEW','{"formalExecutionAllowed":false}',
        '["REVIEW_REQUIRED"]','[]',now(),'${uid(9)}'
      );
      INSERT INTO catalog_import_review_draft (
        candidate_id, base_candidate_revision, draft_payload, review_note, revision,
        created_at, created_by, updated_at, updated_by
      ) VALUES (
        '${uid(2)}',1,'{"catalogType":"tou-plans"}','人工核对中',1,now(),'${uid(9)}',now(),'${uid(9)}'
      );
      INSERT INTO catalog_import_review_draft_event (
        event_id, candidate_id, draft_revision, before_sha256, after_sha256,
        changed_paths_json, actor_id, occurred_at
      ) VALUES (
        '${uid(3)}','${uid(2)}',1,NULL,'${"d".repeat(64)}','["/draftPayload"]','${uid(9)}',now()
      );
    `);

    assert.notEqual(
      sql(name, `UPDATE catalog_import_review_draft_event SET changed_paths_json='[]' WHERE event_id='${uid(3)}';`, true).status,
      0,
    );
    assert.notEqual(
      sql(name, `DELETE FROM catalog_import_review_draft_event WHERE event_id='${uid(3)}';`, true).status,
      0,
    );
    const blockedDown = sql(name, readFileSync(files[3], "utf8"), true);
    assert.notEqual(blockedDown.status, 0);
    assert.match(`${blockedDown.stdout}\n${blockedDown.stderr}`, /CATALOG_IMPORT_REVIEW_DRAFT_NOT_EMPTY/);

    sql(name, "TRUNCATE catalog_import_review_draft_event, catalog_import_review_draft;");
    sql(name, readFileSync(files[3], "utf8"));
    assert.equal(
      sql(name, "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename IN ('catalog_import_review_draft','catalog_import_review_draft_event');").stdout.trim(),
      "0",
    );
    assert.equal(
      sql(name, "SELECT string_agg(version,',' ORDER BY version) FROM schema_migration;").stdout.trim(),
      "000001_catalog_core_initial,000005_catalog_import_review",
    );
    sql(name, readFileSync(files[2], "utf8"));
  } finally {
    docker(["rm", "--force", "--volumes", name], undefined, true);
  }
});

test("import, draft, and rollback writers bump generations once inside successful transactions", async () => {
  assert.ok(existsSync(generationMigration), `missing migration: ${fileURLToPath(generationMigration)}`);
  const name = `yhcpower-review-writer-${randomUUID()}`;
  const password = randomBytes(18).toString("hex");
  try {
    docker([
      "run", "--detach", "--name", name, "--tmpfs", "/var/lib/postgresql/data", "-p", "127.0.0.1::5432",
      "-e", `POSTGRES_PASSWORD=${password}`, "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine",
    ]);
    await ready(name);
    for (const file of allReviewUpMigrations) sql(name, readFileSync(file, "utf8"));
    sql(name, "CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;");
    sql(name, readFileSync(generationMigration, "utf8"));
    sql(name, "ALTER TABLE public.catalog_ui_generation OWNER TO yhcpower_app;");
    const portOutput = docker(["port", name, "5432/tcp"]).stdout.trim();
    const port = portOutput.match(/:(\d+)$/)?.[1];
    assert.ok(port, portOutput);

    const script = `
import asyncio, json, os
from yhcpower_platform.catalog_import.models import ImportBatchApplyRequest, SaveReviewDraftRequest
from yhcpower_platform.catalog_import.repository import PostgresCatalogImportRepository
uid=lambda n:f"00000000-0000-4000-8000-{n:012d}"
async def generations(repo):
 connection=await repo._connection()
 try:
  rows=await connection.fetch("SELECT catalog_type,generation FROM catalog_ui_generation ORDER BY catalog_type")
  return {row["catalog_type"]:row["generation"] for row in rows}
 finally: await connection.close()
async def main():
 repo=PostgresCatalogImportRepository(os.environ["DATABASE_URL"])
 candidates=[
  {"candidateId":uid(2),"targetCatalogType":"geo-grid","targetCategoryCode":"ADMIN_REGION","sourceAssetId":"source","sourceLocator":"synthetic://geo","sourceVersion":"v1","sourceSha256":"a"*64,"sourceRecordKey":"44","provinceCode":"44","gridAreaCode":None,"classification":"VERIFIED_PUBLISHABLE","rawPayload":{"regionCode":"44","displayName":"","level":"PROVINCE","parentRegionCode":"CN","provinceCode":"44"},"mappedPayload":{"regionCode":"44","displayName":"","level":"PROVINCE","parentRegionReleaseId":None,"active":True},"conflictGroup":None,"blockerCodes":[],"issues":[]},
  {"candidateId":uid(3),"targetCatalogType":"tou-plans","targetCategoryCode":"TOU_PLAN","sourceAssetId":"source","sourceLocator":"synthetic://tou","sourceVersion":"v1","sourceSha256":"b"*64,"sourceRecordKey":"TOU:44:ALL","provinceCode":"44","gridAreaCode":None,"classification":"PENDING_REVIEW","rawPayload":{"provinceCode":"44"},"mappedPayload":None,"conflictGroup":None,"blockerCodes":["REVIEW_REQUIRED"],"issues":[{"severity":"BLOCK","code":"REVIEW_REQUIRED","message":"review","fieldPath":"/rawPayload"}]},
 ]
 request=ImportBatchApplyRequest.model_validate({"batchId":uid(1),"sourceManifestSha256":"c"*64,"importerVersion":"writer-v1","summary":{},"candidates":candidates})
 first=await repo.apply_batch(request,uid(9)); after_apply=await generations(repo)
 empty_region=(await repo.list_regions("CN"))[0]["displayName"]
 empty_page=(await repo.list_candidates_page(page=1,page_size=25,target_catalog_type="geo-grid",province_code="44",candidate_status="ACTIVE"))["items"][0]["regionDisplayName"]
 empty_snapshot=(await repo.get_ui_snapshot_projection("geo-grid"))["provinces"][0]["displayName"]
 second=await repo.apply_batch(request,uid(9)); after_idempotent_apply=await generations(repo)
 draft=SaveReviewDraftRequest.model_validate({"baseCandidateRevision":1,"expectedDraftRevision":0,"reviewNote":"reviewed","draftPayload":{"catalogType":"tou-plans","scheduleRepresentation":"MONTH_HOUR_12X24","provinceCode":"44","gridAreaCode":None,"effectiveFrom":None,"effectiveTo":None,"applicableCities":["ALL"],"applicableUserCategories":[],"applicableUserTypes":[],"months":[["FLAT"]*24 for _ in range(12)]}})
 await repo.save_review_draft(uid(3),draft,uid(9)); after_draft=await generations(repo)
 page=await repo.list_candidates_page(page=1,page_size=25,target_catalog_type="tou-plans",province_code="44",candidate_status="ACTIVE")
 stale=None
 try: await repo.save_review_draft(uid(3),draft,uid(9))
 except Exception as error: stale=getattr(error,"code",None)
 after_stale=await generations(repo)
 rollback=await repo.rollback_batch(uid(1),uid(9),"review reset"); after_rollback=await generations(repo)
 stale_page=None
 try: await repo.list_candidates_page(page=2,page_size=25,expected_generation=page["listGeneration"],target_catalog_type="tou-plans",province_code="44",candidate_status="ACTIVE")
 except Exception as error: stale_page=getattr(error,"code",None)
 rollback_again=await repo.rollback_batch(uid(1),uid(9),"review reset"); after_idempotent_rollback=await generations(repo)
 print(json.dumps({"first":first,"emptyRegion":empty_region,"emptyPage":empty_page,"emptySnapshot":empty_snapshot,"second":second,"afterApply":after_apply,"afterIdempotentApply":after_idempotent_apply,"afterDraft":after_draft,"page":page,"stale":stale,"afterStale":after_stale,"rollback":rollback,"afterRollback":after_rollback,"stalePage":stale_page,"rollbackAgain":rollback_again,"afterIdempotentRollback":after_idempotent_rollback}))
asyncio.run(main())`;
    const probe = spawnSync("python", ["-c", script], {
      cwd: root,
      encoding: "utf8",
      shell: false,
      env: {
        ...process.env,
        PYTHONPATH: fileURLToPath(new URL("../../services/platform-api/src", import.meta.url)),
        DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/catalog_test`,
      },
    });
    assert.equal(probe.status, 0, `${probe.stdout}\n${probe.stderr}`);
    const result = JSON.parse(probe.stdout.trim());
    assert.equal(result.first.insertedCount, 2);
    assert.equal(result.emptyRegion, "");
    assert.equal(result.emptyPage, "");
    assert.equal(result.emptySnapshot, "");
    assert.equal(result.second.insertedCount, 0);
    assert.deepEqual(result.afterApply, { "geo-grid": 2, "proxy-tariffs": 2, "tou-plans": 2 });
    assert.deepEqual(result.afterIdempotentApply, result.afterApply);
    assert.deepEqual(result.afterDraft, { "geo-grid": 2, "proxy-tariffs": 2, "tou-plans": 3 });
    assert.equal(result.page.total, 1);
    assert.equal(result.page.summary.candidateCount, 1);
    assert.equal(result.page.items[0].reviewState, "DRAFT_PENDING");
    assert.equal(result.page.items[0].highestIssueSeverity, "BLOCK");
    assert.equal(result.page.listGeneration, "tou-plans:3");
    assert.equal(Buffer.byteLength(JSON.stringify(result.page)) < 100 * 1024, true);
    for (const forbidden of ["rawPayload", "mappedPayload", "projectedPayload", "issues"]) assert.equal(forbidden in result.page.items[0], false);
    assert.equal(result.stale, "VERSION_CONFLICT");
    assert.deepEqual(result.afterStale, result.afterDraft);
    assert.equal(result.rollback.invalidatedCount, 2);
    assert.deepEqual(result.afterRollback, { "geo-grid": 3, "proxy-tariffs": 3, "tou-plans": 4 });
    assert.equal(result.stalePage, "CATALOG_REVIEW_REFRESH_REQUIRED");
    assert.equal(result.rollbackAgain.invalidatedCount, 0);
    assert.deepEqual(result.afterIdempotentRollback, result.afterRollback);
    const explain = JSON.parse(sql(name, `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      SELECT count(*) FROM catalog_import_candidate c
      WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(c.issues_json) issue WHERE issue->>'severity'='BLOCK');`).stdout.trim());
    assert.equal(typeof explain[0].Plan["Actual Total Time"], "number");
    assert.equal(explain[0].Plan["Actual Rows"], 1);
  } finally {
    docker(["rm", "--force", "--volumes", name], undefined, true);
  }
});
