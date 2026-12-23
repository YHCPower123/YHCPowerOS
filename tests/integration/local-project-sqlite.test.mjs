import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  rmSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const upMigrationUrl = new URL(
  "../../database/sqlite/migrations/000001_local_project_initial.up.sql",
  import.meta.url,
);
const downMigrationUrl = new URL(
  "../../database/sqlite/migrations/000001_local_project_initial.down.sql",
  import.meta.url,
);
const sqliteTmpDir = join(
  repositoryRoot,
  "artifacts",
  "verification",
  "ST-008",
  "sqlite-tmp",
);

const id = (value) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;

function rows(db, sql) {
  return db.prepare(sql).all().map((row) => ({ ...row }));
}

function scalar(db, sql) {
  const result = db.prepare(sql).get();
  return result === undefined ? undefined : Object.values(result)[0];
}

function assertSqlFails(db, sql, expected) {
  assert.throws(() => db.exec(sql), expected);
}

function insertProjectVersion(
  db,
  {
    projectId,
    projectVersionId,
    parentProjectVersionId,
    name,
  },
) {
  db.prepare(
    `INSERT INTO project_version (
      project_version_id, project_id, parent_project_version_id, name, saved_at
    ) VALUES (?, ?, ?, ?, ?)`,
  ).run(
    projectVersionId,
    projectId,
    parentProjectVersionId,
    name,
    "2026-09-22T00:01:00Z",
  );
}

function insertLocationSnapshot(db, values = {}) {
  const defaults = {
    locationSnapshotId: id(20),
    projectVersionId: id(10),
    requestEffectiveAt: "2026-09-22T00:00:00Z",
    resultEffectiveAt: "2026-09-22T00:00:00Z",
    requestScopeType: "GLOBAL",
    requestOwnerOemId: null,
    resultScopeType: "GLOBAL",
    resultOwnerOemId: null,
    requestProvinceObjectId: id(101),
    requestCityObjectId: null,
    requestCountyObjectId: null,
    requestGridAreaObjectId: null,
    requestPriceAreaObjectId: null,
    provinceObjectId: id(101),
    provinceReleaseId: id(102),
    provinceVersion: 1,
    provinceOrigin: "USER",
    provinceRelationReleaseId: null,
    cityObjectId: id(103),
    cityReleaseId: id(104),
    cityVersion: 1,
    cityOrigin: "SYSTEM_DEFAULT",
    cityRelationReleaseId: id(105),
    countyObjectId: null,
    countyReleaseId: null,
    countyVersion: null,
    countyOrigin: null,
    countyRelationReleaseId: null,
    gridObjectId: id(106),
    gridReleaseId: id(107),
    gridVersion: 1,
    gridOrigin: "SYSTEM_UNIQUE_MATCH",
    gridRelationReleaseId: id(108),
    priceObjectId: null,
    priceReleaseId: null,
    priceVersion: null,
    priceOrigin: null,
    priceRelationReleaseId: null,
  };
  const value = { ...defaults, ...values };
  db.prepare(
    `INSERT INTO project_location_snapshot (
      location_snapshot_id, project_version_id,
      request_effective_at, request_scope_type, request_owner_oem_id,
      request_province_object_id, request_city_object_id,
      request_county_object_id, request_grid_area_object_id,
      request_price_area_object_id,
      result_effective_at, result_scope_type, result_owner_oem_id,
      province_object_id, province_release_id, province_version,
      province_origin, province_relation_release_id,
      city_object_id, city_release_id, city_version,
      city_origin, city_relation_release_id,
      county_object_id, county_release_id, county_version,
      county_origin, county_relation_release_id,
      grid_object_id, grid_release_id, grid_version,
      grid_origin, grid_relation_release_id,
      price_object_id, price_release_id, price_version,
      price_origin, price_relation_release_id, saved_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    )`,
  ).run(
    value.locationSnapshotId,
    value.projectVersionId,
    value.requestEffectiveAt,
    value.requestScopeType,
    value.requestOwnerOemId,
    value.requestProvinceObjectId,
    value.requestCityObjectId,
    value.requestCountyObjectId,
    value.requestGridAreaObjectId,
    value.requestPriceAreaObjectId,
    value.resultEffectiveAt,
    value.resultScopeType,
    value.resultOwnerOemId,
    value.provinceObjectId,
    value.provinceReleaseId,
    value.provinceVersion,
    value.provinceOrigin,
    value.provinceRelationReleaseId,
    value.cityObjectId,
    value.cityReleaseId,
    value.cityVersion,
    value.cityOrigin,
    value.cityRelationReleaseId,
    value.countyObjectId,
    value.countyReleaseId,
    value.countyVersion,
    value.countyOrigin,
    value.countyRelationReleaseId,
    value.gridObjectId,
    value.gridReleaseId,
    value.gridVersion,
    value.gridOrigin,
    value.gridRelationReleaseId,
    value.priceObjectId,
    value.priceReleaseId,
    value.priceVersion,
    value.priceOrigin,
    value.priceRelationReleaseId,
    "2026-09-22T00:01:00Z",
  );
}

test(
  "local-project migration upgrades, preserves typed snapshots, downgrades and upgrades again",
  () => {
    assert.ok(
      existsSync(upMigrationUrl),
      `missing migration: ${fileURLToPath(upMigrationUrl)}`,
    );
    assert.ok(
      existsSync(downMigrationUrl),
      `missing migration: ${fileURLToPath(downMigrationUrl)}`,
    );

    mkdirSync(sqliteTmpDir, { recursive: true });
    const databasePath = join(sqliteTmpDir, `local-project-${randomUUID()}.sqlite`);
    const databaseArtifacts = [
      databasePath,
      `${databasePath}-wal`,
      `${databasePath}-shm`,
      `${databasePath}-journal`,
    ];
    let db;
    try {
      db = new DatabaseSync(databasePath);
      db.exec(readFileSync(upMigrationUrl, "utf8"));

      assert.equal(
        scalar(
          db,
          `SELECT count(*) FROM sqlite_master
           WHERE type = 'table'
             AND name IN (
               'schema_migration', 'project', 'project_version',
               'project_location_snapshot', 'project_location_resource_snapshot',
               'project_location_issue', 'project_location_issue_detail',
               'project_data_choice', 'project_data_snapshot',
               'project_data_snapshot_item'
             )`,
        ),
        10,
      );
      assert.equal(
        scalar(
          db,
          `SELECT count(*) FROM schema_migration
           WHERE version = '000001_local_project_initial'`,
        ),
        1,
      );

      db.exec(`
        INSERT INTO project VALUES ('${id(1)}', 'SINGLE_ENTERPRISE', '2026-09-22T00:00:00Z');
        INSERT INTO project VALUES ('${id(2)}', 'SINGLE_ENTERPRISE', '2026-09-22T00:00:00Z');
      `);
      insertProjectVersion(db, {
        projectId: id(1),
        projectVersionId: id(10),
        parentProjectVersionId: null,
        name: "Synthetic root",
      });
      insertProjectVersion(db, {
        projectId: id(1),
        projectVersionId: id(11),
        parentProjectVersionId: id(10),
        name: "Synthetic branch A",
      });
      insertProjectVersion(db, {
        projectId: id(1),
        projectVersionId: id(12),
        parentProjectVersionId: id(10),
        name: "Synthetic branch B",
      });
      insertProjectVersion(db, {
        projectId: id(2),
        projectVersionId: id(13),
        parentProjectVersionId: null,
        name: "Other root",
      });

      assertSqlFails(
        db,
        `INSERT INTO project_version VALUES (
          '${id(14)}', '${id(1)}', NULL, 'Second root', '2026-09-22T00:01:00Z'
        )`,
        /LOCAL_PROJECT_SINGLE_ROOT_REQUIRED/,
      );
      assertSqlFails(
        db,
        `INSERT INTO project_version VALUES (
          '${id(15)}', '${id(1)}', '${id(13)}', 'Cross project', '2026-09-22T00:01:00Z'
        )`,
        /LOCAL_PROJECT_PARENT_VERSION_INVALID/,
      );
      assertSqlFails(
        db,
        `INSERT INTO project_version VALUES (
          '${id(16)}', '${id(1)}', '${id(16)}', 'Self parent', '2026-09-22T00:01:00Z'
        )`,
        /LOCAL_PROJECT_PARENT_VERSION_INVALID/,
      );

      insertLocationSnapshot(db);
      assertSqlFails(
        db,
        `INSERT INTO project_location_snapshot (
          location_snapshot_id, project_version_id,
          request_effective_at, request_scope_type, request_owner_oem_id,
          request_province_object_id, request_city_object_id,
          request_county_object_id, request_grid_area_object_id,
          request_price_area_object_id,
          result_effective_at, result_scope_type, result_owner_oem_id,
          saved_at
        ) VALUES (
          '${id(21)}', '${id(11)}', '2026-09-22T00:00:00Z', 'GLOBAL', NULL,
          '${id(101)}', NULL, NULL, NULL, NULL,
          '2026-09-23T00:00:00Z', 'GLOBAL', NULL,
          '2026-09-22T00:01:00Z'
        )`,
        /LOCAL_PROJECT_LOCATION_REQUEST_RESULT_MISMATCH/,
      );
      assert.throws(
        () =>
          insertLocationSnapshot(db, {
            locationSnapshotId: id(22),
            projectVersionId: id(11),
            requestProvinceObjectId: "not-a-uuid",
            provinceObjectId: "not-a-uuid",
          }),
        /project_location_request_ids_uuid_ck|project_location_result_ids_uuid_ck/,
      );

      db.exec(`
        INSERT INTO project_location_resource_snapshot (
          location_snapshot_id, resource_type_code, request_binding_object_id,
          binding_object_id, binding_release_id, binding_version, origin,
          target_type, locator, resource_area_object_id, resource_area_release_id
        ) VALUES (
          '${id(20)}', 'WEATHER_RESOURCE', NULL,
          '${id(109)}', '${id(110)}', 1, 'SYSTEM_UNIQUE_MATCH',
          'REPRESENTATIVE_LOCATION', 'synthetic-locator', NULL, NULL
        );
        INSERT INTO project_location_issue (
          location_snapshot_id, issue_order, contract_version, code, message,
          category_code, field_path, scope_type, owner_oem_id,
          coverage_requested_from, coverage_requested_to,
          coverage_available_from, coverage_available_to, trace_id
        ) VALUES (
          '${id(20)}', 0, '1.0.0', 'NO_EFFECTIVE_RELEASE',
          'No compatible default county is published.', 'REGION_DEFAULT_PATH',
          '/administrativePath/county', 'GLOBAL', NULL,
          NULL, NULL, NULL, NULL, NULL
        );
        INSERT INTO project_location_issue_detail (
          issue_row_id, detail_order, code, message, field_path
        ) VALUES (
          last_insert_rowid(), 0, 'DEFAULT_PATH_MISSING',
          'Selection was left unresolved.', '/administrativePath/county'
        );
      `);
      assertSqlFails(
        db,
        `INSERT INTO project_location_resource_snapshot VALUES (
          '${id(20)}', 'SOLAR_RESOURCE', NULL,
          '${id(111)}', '${id(112)}', 1, 'SYSTEM_UNIQUE_MATCH',
          'REPRESENTATIVE_LOCATION', 'mixed-locator', '${id(113)}', '${id(114)}'
        )`,
        /project_location_resource_target_ck/,
      );
      assertSqlFails(
        db,
        `INSERT INTO project_location_resource_snapshot VALUES (
          '${id(20)}', 'SOLAR_RESOURCE', NULL,
          'not-a-uuid', '${id(112)}', 1, 'SYSTEM_UNIQUE_MATCH',
          'REPRESENTATIVE_LOCATION', 'synthetic-locator', NULL, NULL
        )`,
        /project_location_resource_ids_uuid_ck/,
      );
      assertSqlFails(
        db,
        `INSERT INTO project_location_issue (
          location_snapshot_id, issue_order, contract_version, code, message,
          scope_type, coverage_requested_from, trace_id
        ) VALUES (
          '${id(20)}', 1, '1.0.0', 'COVERAGE_INSUFFICIENT',
          'Invalid typed issue', 'GLOBAL', '2026-09-22T00:00:00+08:00',
          'not-a-uuid'
        )`,
        /project_location_issue_time_ck|project_location_issue_ids_uuid_ck/,
      );

      db.exec(`
        INSERT INTO project_data_choice (
          choice_id, project_version_id, category_code,
          scope_type, owner_oem_id, object_id, release_id, origin,
          coverage_valid_from, coverage_valid_to, local_copy_ref, selected_at
        ) VALUES (
          '${id(30)}', '${id(10)}', 'TOU_PERIOD', 'GLOBAL', NULL,
          '${id(31)}', '${id(32)}', 'USER',
          '2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z',
          'catalog/TOU_PERIOD/${id(32)}.json', '2026-09-22T00:02:00Z'
        );
        INSERT INTO project_data_snapshot (
          snapshot_id, project_version_id, location_snapshot_id, assembled_at
        ) VALUES (
          '${id(40)}', '${id(10)}', '${id(20)}', '2026-09-22T00:03:00Z'
        );
        INSERT INTO project_data_snapshot_item (
          snapshot_item_id, snapshot_id, choice_id, category_code,
          scope_type, owner_oem_id, object_id, release_id,
          coverage_valid_from, coverage_valid_to, local_copy_ref
        ) VALUES (
          '${id(41)}', '${id(40)}', '${id(30)}', 'TOU_PERIOD',
          'GLOBAL', NULL, '${id(31)}', '${id(32)}',
          '2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z',
          'catalog/TOU_PERIOD/${id(32)}.json'
        );
      `);

      assertSqlFails(
        db,
        `INSERT INTO project_data_choice VALUES (
          '${id(33)}', '${id(10)}', 'TOU_PERIOD', 'GLOBAL', '${id(99)}',
          '${id(34)}', '${id(35)}', 'USER', NULL, NULL, NULL,
          '2026-09-22T00:02:00Z'
        )`,
        /project_data_choice_scope_owner_ck/,
      );
      assertSqlFails(
        db,
        `INSERT INTO project_data_choice VALUES (
          '${id(36)}', '${id(10)}', 'TOU_PERIOD', 'GLOBAL', NULL,
          '${id(37)}', '${id(38)}', 'USER',
          '2026-10-01T00:00:00Z', '2026-09-01T00:00:00Z', NULL,
          '2026-09-22T00:02:00Z'
        )`,
        /project_data_choice_coverage_ck/,
      );
      assertSqlFails(
        db,
        `INSERT INTO project_data_choice VALUES (
          'not-a-uuid', '${id(10)}', 'TOU_PERIOD', 'GLOBAL', NULL,
          '${id(37)}', '${id(38)}', 'USER',
          '2026-09-01T00:00:00+08:00', NULL, NULL,
          '2026-09-22T00:02:00Z'
        )`,
        /project_data_choice_ids_uuid_ck|project_data_choice_coverage_time_ck/,
      );
      assertSqlFails(
        db,
        `INSERT INTO project_data_snapshot VALUES (
          '${id(42)}', '${id(11)}', '${id(20)}', '2026-09-22T00:03:00Z'
        )`,
        /LOCAL_PROJECT_SNAPSHOT_LOCATION_VERSION_MISMATCH/,
      );
      assertSqlFails(
        db,
        `INSERT INTO project_data_snapshot VALUES (
          'not-a-uuid', '${id(10)}', '${id(20)}', '2026-09-22T00:03:00Z'
        )`,
        /project_data_snapshot_id_uuid_ck/,
      );

      db.exec(`
        INSERT INTO project_data_choice VALUES (
          '${id(50)}', '${id(10)}', 'TOU_PERIOD', 'GLOBAL', NULL,
          '${id(51)}', '${id(52)}', 'USER',
          '2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z', NULL,
          '2026-09-22T00:04:00Z'
        );
      `);
      assertSqlFails(
        db,
        `INSERT INTO project_data_snapshot_item VALUES (
          '${id(53)}', '${id(40)}', '${id(50)}', 'TOU_PERIOD',
          'GLOBAL', NULL, '${id(51)}', '${id(54)}',
          '2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z',
          'catalog/TOU_PERIOD/${id(54)}.json'
        )`,
        /LOCAL_PROJECT_SNAPSHOT_ITEM_CHOICE_MISMATCH/,
      );
      assertSqlFails(
        db,
        `INSERT INTO project_data_snapshot_item VALUES (
          '${id(55)}', '${id(40)}', '${id(50)}', 'TOU_PERIOD',
          'GLOBAL', NULL, '${id(51)}', '${id(52)}',
          '2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z', '   '
        )`,
        /project_data_snapshot_item_local_copy_ck/,
      );
      assertSqlFails(
        db,
        `INSERT INTO project_data_snapshot_item VALUES (
          'not-a-uuid', '${id(40)}', '${id(50)}', 'TOU_PERIOD',
          'GLOBAL', NULL, '${id(51)}', '${id(52)}',
          '2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z',
          'catalog/TOU_PERIOD/${id(52)}.json'
        )`,
        /project_data_snapshot_item_ids_uuid_ck|project_data_snapshot_item_coverage_time_ck/,
      );

      assert.deepEqual(
        rows(
          db,
          `SELECT resource_type_code, binding_object_id, binding_release_id,
                  binding_version, origin, target_type, locator,
                  resource_area_object_id, resource_area_release_id
           FROM project_location_resource_snapshot
           WHERE location_snapshot_id = '${id(20)}'`,
        ),
        [
          {
            resource_type_code: "WEATHER_RESOURCE",
            binding_object_id: id(109),
            binding_release_id: id(110),
            binding_version: 1,
            origin: "SYSTEM_UNIQUE_MATCH",
            target_type: "REPRESENTATIVE_LOCATION",
            locator: "synthetic-locator",
            resource_area_object_id: null,
            resource_area_release_id: null,
          },
        ],
      );
      assert.deepEqual(
        rows(
          db,
          `SELECT i.code, i.message, i.category_code, i.field_path,
                  i.scope_type, i.owner_oem_id,
                  d.detail_order, d.code AS detail_code,
                  d.message AS detail_message, d.field_path AS detail_field_path
           FROM project_location_issue AS i
           JOIN project_location_issue_detail AS d
             ON d.issue_row_id = i.issue_row_id
           WHERE i.location_snapshot_id = '${id(20)}'`,
        ),
        [
          {
            code: "NO_EFFECTIVE_RELEASE",
            message: "No compatible default county is published.",
            category_code: "REGION_DEFAULT_PATH",
            field_path: "/administrativePath/county",
            scope_type: "GLOBAL",
            owner_oem_id: null,
            detail_order: 0,
            detail_code: "DEFAULT_PATH_MISSING",
            detail_message: "Selection was left unresolved.",
            detail_field_path: "/administrativePath/county",
          },
        ],
      );

      assertSqlFails(
        db,
        `UPDATE project_version SET name = 'Changed' WHERE project_version_id = '${id(10)}'`,
        /LOCAL_PROJECT_VERSION_IMMUTABLE/,
      );
      assertSqlFails(
        db,
        `DELETE FROM project_location_resource_snapshot
         WHERE location_snapshot_id = '${id(20)}'`,
        /LOCAL_PROJECT_LOCATION_RESOURCE_IMMUTABLE/,
      );
      assertSqlFails(
        db,
        `UPDATE project_data_choice SET release_id = '${id(99)}'
         WHERE choice_id = '${id(30)}'`,
        /LOCAL_PROJECT_DATA_CHOICE_IMMUTABLE/,
      );
      assertSqlFails(
        db,
        `DELETE FROM project_data_snapshot_item WHERE snapshot_item_id = '${id(41)}'`,
        /LOCAL_PROJECT_SNAPSHOT_ITEM_IMMUTABLE/,
      );

      assert.equal(
        scalar(
          db,
          `SELECT release_id FROM project_data_snapshot_item
           WHERE snapshot_item_id = '${id(41)}'`,
        ),
        id(32),
        "new choices must not alter the frozen snapshot release",
      );

      db.exec(readFileSync(downMigrationUrl, "utf8"));
      assert.equal(
        scalar(
          db,
          `SELECT count(*) FROM sqlite_master
           WHERE type = 'table'
             AND name IN (
               'schema_migration', 'project', 'project_version',
               'project_location_snapshot', 'project_location_resource_snapshot',
               'project_location_issue', 'project_location_issue_detail',
               'project_data_choice', 'project_data_snapshot',
               'project_data_snapshot_item'
             )`,
        ),
        0,
      );

      db.exec(readFileSync(upMigrationUrl, "utf8"));
      assert.equal(
        scalar(
          db,
          `SELECT count(*) FROM sqlite_master
           WHERE type = 'table'
             AND name IN (
               'schema_migration', 'project', 'project_version',
               'project_location_snapshot', 'project_location_resource_snapshot',
               'project_location_issue', 'project_location_issue_detail',
               'project_data_choice', 'project_data_snapshot',
               'project_data_snapshot_item'
             )`,
        ),
        10,
      );
      db.exec(`
        INSERT INTO project VALUES ('${id(1)}', 'SINGLE_ENTERPRISE', '2026-09-22T00:00:00Z');
        INSERT INTO project_version VALUES (
          '${id(10)}', '${id(1)}', NULL, 'Synthetic root', '2026-09-22T00:01:00Z'
        );
      `);
      assertSqlFails(
        db,
        `INSERT INTO project_version VALUES (
          '${id(14)}', '${id(1)}', NULL, 'Second root', '2026-09-22T00:01:00Z'
        )`,
        /LOCAL_PROJECT_SINGLE_ROOT_REQUIRED/,
      );
    } finally {
      db?.close();
      for (const artifact of databaseArtifacts) {
        rmSync(artifact, { force: true });
      }
      if (existsSync(sqliteTmpDir) && readdirSync(sqliteTmpDir).length === 0) {
        rmdirSync(sqliteTmpDir);
      }
      assert.equal(
        databaseArtifacts.some((artifact) => existsSync(artifact)),
        false,
        "the test must remove only its own SQLite artifacts",
      );
      assert.equal(
        existsSync(sqliteTmpDir) ? readdirSync(sqliteTmpDir).length : 0,
        0,
        `SQLite temp directory must be empty: ${dirname(databasePath)}`,
      );
    }
  },
);
