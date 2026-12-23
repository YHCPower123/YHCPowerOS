import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const catalogUpUrl = new URL(
  "../../database/postgres/migrations/000001_catalog_core_initial.up.sql",
  import.meta.url,
);
const geoUpUrl = new URL(
  "../../database/postgres/migrations/000002_geo_grid_initial.up.sql",
  import.meta.url,
);
const geoDownUrl = new URL(
  "../../database/postgres/migrations/000002_geo_grid_initial.down.sql",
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
      [result.stdout, result.stderr].filter(Boolean).join("\n")
        || "Docker command failed without diagnostic output",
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
      "geo_grid_test",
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
      ["exec", containerName, "pg_isready", "-U", "postgres", "-d", "geo_grid_test"],
      { allowFailure: true },
    );
    if (result.status === 0) {
      consecutiveReadyChecks += 1;
      if (consecutiveReadyChecks === 2) return;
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
  assert.match(output(result), new RegExp(expectedMessage));
}

const uuid = (value) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;

function catalogRecordSql(objectNumber, releaseNumber, categoryCode, actorId) {
  return `
    INSERT INTO catalog_object (
      object_id, category_code, scope_type, owner_oem_id, created_at, created_by
    ) VALUES (
      '${uuid(objectNumber)}', '${categoryCode}', 'GLOBAL', NULL,
      '2026-01-01T00:00:00Z', '${actorId}'
    );
    INSERT INTO catalog_release (
      release_id, object_id, version, status, valid_from, valid_to,
      created_at, created_by, published_at, published_by, schema_version
    ) VALUES (
      '${uuid(releaseNumber)}', '${uuid(objectNumber)}', 1, 'DRAFT',
      '2026-01-01T00:00:00Z', NULL, '2026-01-01T00:00:00Z',
      '${actorId}', NULL, NULL, '1.0.0'
    );
    INSERT INTO catalog_release_source (
      source_id, release_id, source_type_code, locator, source_version, sha256
    ) VALUES (
      '${uuid(releaseNumber + 10000)}', '${uuid(releaseNumber)}',
      'SYNTHETIC_SOURCE', 'synthetic://${releaseNumber}', NULL, NULL
    );
  `;
}

test(
  "geo-grid migration upgrades, enforces typed invariants, downgrades and upgrades again",
  async () => {
    assert.ok(existsSync(catalogUpUrl), `missing migration: ${fileURLToPath(catalogUpUrl)}`);
    assert.ok(existsSync(geoUpUrl), `missing migration: ${fileURLToPath(geoUpUrl)}`);
    assert.ok(existsSync(geoDownUrl), `missing migration: ${fileURLToPath(geoDownUrl)}`);

    const containerName = `yhcpower-st007-pg-${randomUUID()}`;
    const password = randomBytes(24).toString("hex");
    const actorId = uuid(900000);

    const releases = {
      country: 101,
      provinceA: 102,
      provinceB: 103,
      cityA: 104,
      cityB: 105,
      countyA: 106,
      invalidAdmin: 107,
      defaultPath: 201,
      crossPath: 202,
      grid: 301,
      gridBinding: 401,
      price: 501,
      priceBinding: 601,
      resourceBinding: 701,
      mixedResource: 702,
      missingPayload: 801,
      wrongCategory: 901,
    };

    try {
      docker([
        "run",
        "--detach",
        "--name",
        containerName,
        "--tmpfs",
        "/var/lib/postgresql/data",
        "-e",
        `POSTGRES_PASSWORD=${password}`,
        "-e",
        "POSTGRES_DB=geo_grid_test",
        "postgres:17-alpine",
      ]);
      await waitForPostgres(containerName);
      const mounts = JSON.parse(
        docker(["inspect", "--format", "{{json .Mounts}}", containerName]).stdout.trim(),
      );
      assert.equal(
        mounts.some((mount) => mount.Type === "volume"),
        false,
        "ST-007 PostgreSQL must not create a Docker volume",
      );
      applySqlFile(containerName, catalogUpUrl);
      applySqlFile(containerName, geoUpUrl);

      assert.equal(
        psql(
          containerName,
          `
            SELECT string_agg(tablename, ',' ORDER BY tablename)
            FROM pg_tables
            WHERE schemaname = 'public'
              AND tablename IN (
                'admin_region', 'region_default_path', 'grid_area',
                'region_grid_binding', 'price_area',
                'region_price_area_binding', 'region_resource_binding'
              );
          `,
        ).stdout.trim(),
        "admin_region,grid_area,price_area,region_default_path,region_grid_binding,region_price_area_binding,region_resource_binding",
      );
      assert.equal(
        psql(
          containerName,
          "SELECT count(*) FROM schema_migration WHERE version = '000002_geo_grid_initial';",
        ).stdout.trim(),
        "1",
      );

      const definitions = [
        [1, releases.country, "ADMIN_REGION"],
        [2, releases.provinceA, "ADMIN_REGION"],
        [3, releases.provinceB, "ADMIN_REGION"],
        [4, releases.cityA, "ADMIN_REGION"],
        [5, releases.cityB, "ADMIN_REGION"],
        [6, releases.countyA, "ADMIN_REGION"],
        [7, releases.invalidAdmin, "ADMIN_REGION"],
        [21, releases.defaultPath, "REGION_DEFAULT_PATH"],
        [22, releases.crossPath, "REGION_DEFAULT_PATH"],
        [31, releases.grid, "GRID_AREA"],
        [41, releases.gridBinding, "REGION_GRID_BINDING"],
        [51, releases.price, "PRICE_AREA"],
        [61, releases.priceBinding, "REGION_PRICE_AREA_BINDING"],
        [71, releases.resourceBinding, "REGION_RESOURCE_BINDING"],
        [72, releases.mixedResource, "REGION_RESOURCE_BINDING"],
        [81, releases.missingPayload, "ADMIN_REGION"],
        [91, releases.wrongCategory, "GRID_AREA"],
        [101, 1001, "ADMIN_REGION"],
        [102, 1002, "REGION_DEFAULT_PATH"],
        [103, 1003, "GRID_AREA"],
        [104, 1004, "REGION_GRID_BINDING"],
        [105, 1005, "PRICE_AREA"],
        [106, 1006, "REGION_PRICE_AREA_BINDING"],
        [107, 1007, "REGION_RESOURCE_BINDING"],
      ];
      psql(
        containerName,
        definitions
          .map(([objectNumber, releaseNumber, categoryCode]) =>
            catalogRecordSql(objectNumber, releaseNumber, categoryCode, actorId),
          )
          .join("\n"),
      );

      assertSqlFails(
        containerName,
        `INSERT INTO admin_region VALUES ('${uuid(releases.wrongCategory)}', 'BAD', 'Bad', 'COUNTRY', NULL, true);`,
        "GEO_GRID_CATEGORY_MISMATCH",
      );

      psql(
        containerName,
        `
          INSERT INTO admin_region VALUES
            ('${uuid(releases.country)}', 'COUNTRY_SYNTHETIC', 'Synthetic country', 'COUNTRY', NULL, true),
            ('${uuid(releases.provinceA)}', 'PROVINCE_A', 'Province A', 'PROVINCE', '${uuid(releases.country)}', true),
            ('${uuid(releases.provinceB)}', 'PROVINCE_B', 'Province B', 'PROVINCE', '${uuid(releases.country)}', true),
            ('${uuid(releases.cityA)}', 'CITY_A', 'City A', 'CITY', '${uuid(releases.provinceA)}', true),
            ('${uuid(releases.cityB)}', 'CITY_B', 'City B', 'CITY', '${uuid(releases.provinceB)}', true),
            ('${uuid(releases.countyA)}', 'COUNTY_A', 'County A', 'COUNTY', '${uuid(releases.cityA)}', true);
        `,
      );
      assertSqlFails(
        containerName,
        `INSERT INTO admin_region VALUES ('${uuid(releases.invalidAdmin)}', 'BAD_CITY', 'Bad city', 'CITY', '${uuid(releases.country)}', true);`,
        "REGION_HIERARCHY_INCOMPATIBLE",
      );
      assertSqlFails(
        containerName,
        `INSERT INTO region_default_path VALUES ('${uuid(releases.crossPath)}', 'PROVINCE_TO_DEFAULT_CITY', '${uuid(releases.provinceA)}', '${uuid(releases.cityB)}');`,
        "DEFAULT_PATH_CROSS_PROVINCE",
      );

      psql(
        containerName,
        `
          INSERT INTO region_default_path VALUES (
            '${uuid(releases.defaultPath)}', 'PROVINCE_TO_DEFAULT_CITY',
            '${uuid(releases.provinceA)}', '${uuid(releases.cityA)}'
          );
          INSERT INTO grid_area VALUES (
            '${uuid(releases.grid)}', 'GRID_SYNTHETIC', 'Synthetic grid'
          );
          INSERT INTO region_grid_binding VALUES (
            '${uuid(releases.gridBinding)}', '${uuid(releases.countyA)}',
            '${uuid(releases.grid)}', true
          );
          INSERT INTO price_area VALUES (
            '${uuid(releases.price)}', 'PRICE_SYNTHETIC', 'Synthetic price'
          );
          INSERT INTO region_price_area_binding VALUES (
            '${uuid(releases.priceBinding)}', NULL, '${uuid(releases.grid)}',
            '${uuid(releases.price)}', true
          );
          INSERT INTO region_resource_binding VALUES (
            '${uuid(releases.resourceBinding)}', '${uuid(releases.countyA)}',
            'WEATHER_RESOURCE', 'REPRESENTATIVE_LOCATION', 'synthetic-locator',
            NULL, NULL, true
          );
        `,
      );
      assertSqlFails(
        containerName,
        `
          INSERT INTO region_resource_binding VALUES (
            '${uuid(releases.mixedResource)}', '${uuid(releases.countyA)}',
            'WEATHER_RESOURCE', 'REPRESENTATIVE_LOCATION', 'mixed-locator',
            '${uuid(7201)}', '${uuid(7202)}', false
          );
        `,
        "region_resource_target_shape_ck",
      );
      assertSqlFails(
        containerName,
        `
          UPDATE catalog_release
          SET status = 'PUBLISHED', published_at = '2026-01-02T00:00:00Z',
              published_by = '${actorId}'
          WHERE release_id = '${uuid(releases.missingPayload)}';
        `,
        "GEO_GRID_PAYLOAD_REQUIRED",
      );

      const publishedReleaseIds = [
        releases.country,
        releases.provinceA,
        releases.provinceB,
        releases.cityA,
        releases.cityB,
        releases.countyA,
        releases.defaultPath,
        releases.grid,
        releases.gridBinding,
        releases.price,
        releases.priceBinding,
        releases.resourceBinding,
      ];
      psql(
        containerName,
        `
          UPDATE catalog_release
          SET status = 'PUBLISHED', published_at = '2026-01-02T00:00:00Z',
              published_by = '${actorId}'
          WHERE release_id IN (${publishedReleaseIds.map((value) => `'${uuid(value)}'`).join(",")});
        `,
      );

      assert.equal(
        psql(
          containerName,
          `
            SELECT ar.region_code || '|' || ga.grid_area_code || '|' || pa.price_area_code
            FROM admin_region ar
            JOIN region_grid_binding rgb ON rgb.region_release_id = ar.release_id
            JOIN grid_area ga ON ga.release_id = rgb.grid_area_release_id
            JOIN region_price_area_binding rpab ON rpab.grid_area_release_id = ga.release_id
            JOIN price_area pa ON pa.release_id = rpab.price_area_release_id
            WHERE ar.release_id = '${uuid(releases.countyA)}';
          `,
        ).stdout.trim(),
        "COUNTY_A|GRID_SYNTHETIC|PRICE_SYNTHETIC",
      );

      const immutableCases = [
        ["admin_region", releases.country, 1001, "display_name = 'Changed'"],
        ["region_default_path", releases.defaultPath, 1002, "path_type = path_type"],
        ["grid_area", releases.grid, 1003, "display_name = 'Changed'"],
        ["region_grid_binding", releases.gridBinding, 1004, "is_default = NOT is_default"],
        ["price_area", releases.price, 1005, "display_name = 'Changed'"],
        ["region_price_area_binding", releases.priceBinding, 1006, "is_default = NOT is_default"],
        ["region_resource_binding", releases.resourceBinding, 1007, "is_default = NOT is_default"],
      ];
      for (const [table, publishedRelease, draftRelease, update] of immutableCases) {
        assertSqlFails(
          containerName,
          `UPDATE ${table} SET ${update} WHERE release_id = '${uuid(publishedRelease)}';`,
          "PUBLISHED_RELEASE_IMMUTABLE",
        );
        assertSqlFails(
          containerName,
          `UPDATE ${table} SET release_id = '${uuid(draftRelease)}' WHERE release_id = '${uuid(publishedRelease)}';`,
          "PUBLISHED_RELEASE_IMMUTABLE",
        );
        assertSqlFails(
          containerName,
          `DELETE FROM ${table} WHERE release_id = '${uuid(publishedRelease)}';`,
          "PUBLISHED_RELEASE_IMMUTABLE",
        );
      }

      applySqlFile(containerName, geoDownUrl);
      assert.equal(
        psql(
          containerName,
          `
            SELECT
              (SELECT count(*) FROM pg_tables WHERE schemaname = 'public'
                AND tablename IN (
                  'admin_region', 'region_default_path', 'grid_area',
                  'region_grid_binding', 'price_area',
                  'region_price_area_binding', 'region_resource_binding'
                ))::text || '|' ||
              (SELECT count(*) FROM pg_tables WHERE schemaname = 'public'
                AND tablename IN (
                  'schema_migration', 'catalog_object', 'catalog_release',
                  'catalog_release_source'
                ))::text || '|' ||
              (SELECT count(*) FROM schema_migration
                WHERE version = '000001_catalog_core_initial')::text || '|' ||
              (SELECT count(*) FROM schema_migration
                WHERE version = '000002_geo_grid_initial')::text;
          `,
        ).stdout.trim(),
        "0|4|1|0",
      );

      applySqlFile(containerName, geoUpUrl);
      assert.equal(
        psql(
          containerName,
          `
            SELECT
              (SELECT count(*) FROM pg_tables WHERE schemaname = 'public'
                AND tablename IN (
                  'admin_region', 'region_default_path', 'grid_area',
                  'region_grid_binding', 'price_area',
                  'region_price_area_binding', 'region_resource_binding'
                ))::text || '|' ||
              (SELECT count(*) FROM schema_migration
                WHERE version = '000002_geo_grid_initial')::text;
          `,
        ).stdout.trim(),
        "7|1",
      );
      assertSqlFails(
        containerName,
        `INSERT INTO admin_region VALUES ('${uuid(releases.wrongCategory)}', 'BAD', 'Bad', 'COUNTRY', NULL, true);`,
        "GEO_GRID_CATEGORY_MISMATCH",
      );
      assertSqlFails(
        containerName,
        `
          UPDATE catalog_release
          SET status = 'PUBLISHED', published_at = '2026-01-02T00:00:00Z',
              published_by = '${actorId}'
          WHERE release_id = '${uuid(releases.missingPayload)}';
        `,
        "GEO_GRID_PAYLOAD_REQUIRED",
      );
    } finally {
      docker(["rm", "--force", "--volumes", containerName], { allowFailure: true });
    }
  },
);
