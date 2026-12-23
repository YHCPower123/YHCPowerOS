import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const upMigrationUrl = new URL(
  "../../database/postgres/migrations/000001_catalog_core_initial.up.sql",
  import.meta.url,
);
const downMigrationUrl = new URL(
  "../../database/postgres/migrations/000001_catalog_core_initial.down.sql",
  import.meta.url,
);

function docker(args, options = {}) {
  const { allowFailure = false, input } = options;
  const result = spawnSync("docker", args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    input,
    shell: false,
  });
  if (!allowFailure && result.status !== 0) {
    throw new Error(
      [result.stdout, result.stderr].filter(Boolean).join("\n") ||
        "Docker command failed without diagnostic output",
    );
  }
  return result;
}

function psql(containerName, sql, options = {}) {
  return docker(
    [
      "exec",
      "-i",
      containerName,
      "psql",
      "-U",
      "postgres",
      "-d",
      "catalog_core_test",
      "-v",
      "ON_ERROR_STOP=1",
      "-qAt",
    ],
    { ...options, input: sql },
  );
}

function applySqlFile(containerName, fileUrl) {
  return psql(containerName, readFileSync(fileUrl, "utf8"));
}

async function waitForPostgres(containerName) {
  let consecutiveReadyChecks = 0;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const result = docker(
      [
        "exec",
        containerName,
        "pg_isready",
        "-U",
        "postgres",
        "-d",
        "catalog_core_test",
      ],
      { allowFailure: true },
    );
    if (result.status === 0) {
      consecutiveReadyChecks += 1;
      if (consecutiveReadyChecks === 2) {
        return;
      }
    } else {
      consecutiveReadyChecks = 0;
    }
    await wait(500);
  }
  throw new Error("PostgreSQL did not become ready within 30 attempts");
}

function output(result) {
  return [result.stdout, result.stderr].filter(Boolean).join("\n");
}

function assertSqlFails(containerName, sql, expectedMessage) {
  const result = psql(containerName, sql, { allowFailure: true });
  assert.notEqual(result.status, 0, "SQL must fail closed");
  if (expectedMessage !== undefined) {
    assert.match(output(result), new RegExp(expectedMessage));
  }
}

test(
  "catalog core migration upgrades, enforces invariants, downgrades and upgrades again",
  async () => {
    assert.ok(
      existsSync(upMigrationUrl),
      `missing migration: ${fileURLToPath(upMigrationUrl)}`,
    );
    assert.ok(
      existsSync(downMigrationUrl),
      `missing migration: ${fileURLToPath(downMigrationUrl)}`,
    );

    const containerName = `yhcpower-st006-pg-${randomUUID()}`;
    const password = randomBytes(24).toString("hex");
    const globalObjectId = "11111111-1111-4111-8111-111111111111";
    const oemObjectId = "22222222-2222-4222-8222-222222222222";
    const ownerOemId = "33333333-3333-4333-8333-333333333333";
    const actorId = "44444444-4444-4444-8444-444444444444";
    const releaseId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const draftTargetReleaseId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const sourceId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const sourceSha =
      "34f4afef47b9f5f5008936390948c36e32d79bd6fea39a80dceecf2991b594d2";

    try {
      docker([
        "run",
        "--detach",
        "--name",
        containerName,
        "-e",
        `POSTGRES_PASSWORD=${password}`,
        "-e",
        "POSTGRES_DB=catalog_core_test",
        "postgres:17-alpine",
      ]);
      await waitForPostgres(containerName);
      applySqlFile(containerName, upMigrationUrl);

      const tables = psql(
        containerName,
        `
          SELECT string_agg(tablename, ',' ORDER BY tablename)
          FROM pg_tables
          WHERE schemaname = 'public'
            AND tablename IN (
              'schema_migration',
              'catalog_object',
              'catalog_release',
              'catalog_release_source'
            );
        `,
      );
      assert.equal(
        tables.stdout.trim(),
        "catalog_object,catalog_release,catalog_release_source,schema_migration",
      );
      assert.equal(
        psql(
          containerName,
          "SELECT count(*) FROM schema_migration WHERE version = '000001_catalog_core_initial';",
        ).stdout.trim(),
        "1",
      );

      psql(
        containerName,
        `
          INSERT INTO catalog_object (
            object_id, category_code, scope_type, owner_oem_id, created_at, created_by
          ) VALUES
            ('${globalObjectId}', 'ADMIN_REGION', 'GLOBAL', NULL, '2026-09-21T00:00:00Z', '${actorId}'),
            ('${oemObjectId}', 'ADMIN_REGION', 'OEM', '${ownerOemId}', '2026-09-21T00:00:00Z', '${actorId}');
        `,
      );
      assertSqlFails(
        containerName,
        `
          INSERT INTO catalog_object VALUES (
            '55555555-5555-4555-8555-555555555555', 'ADMIN_REGION', 'GLOBAL',
            '${ownerOemId}', '2026-09-21T00:00:00Z', '${actorId}'
          );
        `,
      );
      assertSqlFails(
        containerName,
        `
          INSERT INTO catalog_object VALUES (
            '66666666-6666-4666-8666-666666666666', 'ADMIN_REGION', 'OEM',
            NULL, '2026-09-21T00:00:00Z', '${actorId}'
          );
        `,
      );
      assertSqlFails(
        containerName,
        `UPDATE catalog_object SET category_code = 'OTHER_CATEGORY' WHERE object_id = '${globalObjectId}';`,
        "CATALOG_OBJECT_IMMUTABLE",
      );
      assertSqlFails(
        containerName,
        `DELETE FROM catalog_object WHERE object_id = '${oemObjectId}';`,
        "CATALOG_OBJECT_IMMUTABLE",
      );

      assertSqlFails(
        containerName,
        `
          INSERT INTO catalog_release VALUES (
            '77777777-7777-4777-8777-777777777777', '${globalObjectId}', 0, 'DRAFT',
            '2026-09-21T00:00:00Z', NULL, '2026-09-21T00:00:00Z', '${actorId}',
            NULL, NULL, '1.0.0'
          );
        `,
      );
      assertSqlFails(
        containerName,
        `
          INSERT INTO catalog_release VALUES (
            '88888888-8888-4888-8888-888888888888', '${globalObjectId}', 2, 'DRAFT',
            '2026-09-22T00:00:00Z', '2026-09-21T00:00:00Z',
            '2026-09-21T00:00:00Z', '${actorId}', NULL, NULL, '1.0.0'
          );
        `,
      );
      assertSqlFails(
        containerName,
        `
          INSERT INTO catalog_release VALUES (
            '99999999-9999-4999-8999-999999999999', '${globalObjectId}', 3, 'PUBLISHED',
            '2026-09-21T00:00:00Z', NULL, '2026-09-21T00:00:00Z', '${actorId}',
            '2026-09-21T01:00:00Z', '${actorId}', '1.0.0'
          );
        `,
        "ILLEGAL_STATE_TRANSITION",
      );

      psql(
        containerName,
        `
          INSERT INTO catalog_release VALUES (
            '${releaseId}', '${globalObjectId}', 1, 'DRAFT',
            '2026-09-21T00:00:00Z', NULL, '2026-09-21T00:00:00Z', '${actorId}',
            NULL, NULL, '1.0.0'
          );
          INSERT INTO catalog_release VALUES (
            '${draftTargetReleaseId}', '${oemObjectId}', 1, 'DRAFT',
            '2026-09-21T00:00:00Z', NULL, '2026-09-21T00:00:00Z', '${actorId}',
            NULL, NULL, '1.0.0'
          );
        `,
      );
      assertSqlFails(
        containerName,
        `
          INSERT INTO catalog_release VALUES (
            'cccccccc-cccc-4ccc-8ccc-cccccccccccc', '${globalObjectId}', 1, 'DRAFT',
            '2026-09-21T00:00:00Z', NULL, '2026-09-21T00:00:00Z', '${actorId}',
            NULL, NULL, '1.0.0'
          );
        `,
      );
      assertSqlFails(
        containerName,
        `
          UPDATE catalog_release
          SET status = 'PUBLISHED',
              published_at = '2026-09-21T01:00:00Z',
              published_by = '${actorId}'
          WHERE release_id = '${releaseId}';
        `,
        "SOURCE_REQUIRED",
      );

      psql(
        containerName,
        `
          INSERT INTO catalog_release_source (
            source_id, release_id, source_type_code, locator, source_version, sha256
          ) VALUES (
            '${sourceId}', '${releaseId}', 'ADMIN_ENTRY',
            'admin://catalog/release/source', '2026-09-21', '${sourceSha}'
          );
          UPDATE catalog_release
          SET status = 'PUBLISHED',
              published_at = '2026-09-21T01:00:00Z',
              published_by = '${actorId}'
          WHERE release_id = '${releaseId}';
        `,
      );

      assertSqlFails(
        containerName,
        `UPDATE catalog_release SET valid_to = '2027-09-21T00:00:00Z' WHERE release_id = '${releaseId}';`,
        "PUBLISHED_RELEASE_IMMUTABLE",
      );
      assertSqlFails(
        containerName,
        `UPDATE catalog_release SET status = 'DRAFT' WHERE release_id = '${releaseId}';`,
        "ILLEGAL_STATE_TRANSITION",
      );
      assertSqlFails(
        containerName,
        `
          INSERT INTO catalog_release_source VALUES (
            'dddddddd-dddd-4ddd-8ddd-dddddddddddd', '${releaseId}', 'ADMIN_ENTRY',
            'admin://catalog/release/second', NULL, NULL
          );
        `,
        "PUBLISHED_RELEASE_IMMUTABLE",
      );
      assertSqlFails(
        containerName,
        `UPDATE catalog_release_source SET release_id = '${draftTargetReleaseId}' WHERE release_id = '${releaseId}' AND source_id = '${sourceId}';`,
        "PUBLISHED_RELEASE_IMMUTABLE",
      );
      assertSqlFails(
        containerName,
        `UPDATE catalog_release_source SET locator = 'admin://changed' WHERE release_id = '${releaseId}' AND source_id = '${sourceId}';`,
        "PUBLISHED_RELEASE_IMMUTABLE",
      );
      assertSqlFails(
        containerName,
        `DELETE FROM catalog_release_source WHERE release_id = '${releaseId}' AND source_id = '${sourceId}';`,
        "PUBLISHED_RELEASE_IMMUTABLE",
      );

      psql(
        containerName,
        `UPDATE catalog_release SET status = 'INACTIVE' WHERE release_id = '${releaseId}';`,
      );
      assert.equal(
        psql(
          containerName,
          `
            SELECT r.status || '|' || s.source_type_code || '|' || s.locator || '|' ||
              s.source_version || '|' || s.sha256
            FROM catalog_release AS r
            JOIN catalog_release_source AS s ON s.release_id = r.release_id
            WHERE r.release_id = '${releaseId}';
          `,
        ).stdout.trim(),
        `INACTIVE|ADMIN_ENTRY|admin://catalog/release/source|2026-09-21|${sourceSha}`,
      );
      assertSqlFails(
        containerName,
        `DELETE FROM catalog_release WHERE release_id = '${releaseId}';`,
        "PUBLISHED_RELEASE_IMMUTABLE",
      );

      applySqlFile(containerName, downMigrationUrl);
      assert.equal(
        psql(
          containerName,
          `
            SELECT count(*)
            FROM (VALUES
              (to_regclass('public.schema_migration')),
              (to_regclass('public.catalog_object')),
              (to_regclass('public.catalog_release')),
              (to_regclass('public.catalog_release_source'))
            ) AS relations(relation)
            WHERE relation IS NOT NULL;
          `,
        ).stdout.trim(),
        "0",
      );

      applySqlFile(containerName, upMigrationUrl);
      assert.equal(
        psql(
          containerName,
          `
            SELECT
              (SELECT count(*) FROM pg_tables
                WHERE schemaname = 'public'
                  AND tablename IN (
                    'schema_migration', 'catalog_object',
                    'catalog_release', 'catalog_release_source'
                  ))::text
              || '|'
              || (SELECT count(*) FROM schema_migration
                    WHERE version = '000001_catalog_core_initial')::text;
          `,
        ).stdout.trim(),
        "4|1",
      );
    } finally {
      docker(["rm", "--force", containerName], { allowFailure: true });
    }
  },
);
