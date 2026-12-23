PRAGMA foreign_keys = ON;

BEGIN;

CREATE TABLE schema_migration (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE project (
  project_id TEXT PRIMARY KEY
    CONSTRAINT project_id_uuid_ck CHECK (
      length(project_id) = 36
      AND lower(project_id) = project_id
      AND substr(project_id, 9, 1) = '-'
      AND substr(project_id, 14, 1) = '-'
      AND substr(project_id, 19, 1) = '-'
      AND substr(project_id, 24, 1) = '-'
      AND replace(project_id, '-', '') NOT GLOB '*[^0-9a-f]*'
    ),
  project_kind TEXT NOT NULL
    CHECK (project_kind IN ('SINGLE_ENTERPRISE', 'REGIONAL')),
  created_at TEXT NOT NULL
    CHECK (created_at GLOB '????-??-??T??:??:??*Z' AND datetime(created_at) IS NOT NULL)
);

CREATE TABLE project_version (
  project_version_id TEXT PRIMARY KEY
    CONSTRAINT project_version_id_uuid_ck CHECK (
      length(project_version_id) = 36
      AND lower(project_version_id) = project_version_id
      AND substr(project_version_id, 9, 1) = '-'
      AND substr(project_version_id, 14, 1) = '-'
      AND substr(project_version_id, 19, 1) = '-'
      AND substr(project_version_id, 24, 1) = '-'
      AND replace(project_version_id, '-', '') NOT GLOB '*[^0-9a-f]*'
    ),
  project_id TEXT NOT NULL REFERENCES project(project_id),
  parent_project_version_id TEXT NULL REFERENCES project_version(project_version_id),
  name TEXT NOT NULL CHECK (trim(name) <> ''),
  saved_at TEXT NOT NULL
    CHECK (saved_at GLOB '????-??-??T??:??:??*Z' AND datetime(saved_at) IS NOT NULL),
  CONSTRAINT project_version_parent_uuid_ck CHECK (
    parent_project_version_id IS NULL
    OR (
      length(parent_project_version_id) = 36
      AND lower(parent_project_version_id) = parent_project_version_id
      AND substr(parent_project_version_id, 9, 1) = '-'
      AND substr(parent_project_version_id, 14, 1) = '-'
      AND substr(parent_project_version_id, 19, 1) = '-'
      AND substr(parent_project_version_id, 24, 1) = '-'
      AND replace(parent_project_version_id, '-', '') NOT GLOB '*[^0-9a-f]*'
    )
  ),
  CONSTRAINT project_version_project_id_uuid_ck CHECK (
    length(project_id) = 36
    AND lower(project_id) = project_id
    AND substr(project_id, 9, 1) = '-'
    AND substr(project_id, 14, 1) = '-'
    AND substr(project_id, 19, 1) = '-'
    AND substr(project_id, 24, 1) = '-'
    AND replace(project_id, '-', '') NOT GLOB '*[^0-9a-f]*'
  )
);

CREATE UNIQUE INDEX project_version_single_root_uk
  ON project_version(project_id)
  WHERE parent_project_version_id IS NULL;

CREATE TRIGGER project_version_lineage_insert
BEFORE INSERT ON project_version
BEGIN
  SELECT CASE
    WHEN NEW.parent_project_version_id IS NULL
      AND EXISTS (
        SELECT 1 FROM project_version WHERE project_id = NEW.project_id
      )
    THEN RAISE(ABORT, 'LOCAL_PROJECT_SINGLE_ROOT_REQUIRED')
  END;
  SELECT CASE
    WHEN NEW.parent_project_version_id IS NOT NULL
      AND (
        NEW.parent_project_version_id = NEW.project_version_id
        OR NOT EXISTS (
          SELECT 1
          FROM project_version
          WHERE project_version_id = NEW.parent_project_version_id
            AND project_id = NEW.project_id
        )
      )
    THEN RAISE(ABORT, 'LOCAL_PROJECT_PARENT_VERSION_INVALID')
  END;
END;

CREATE TABLE project_location_snapshot (
  location_snapshot_id TEXT PRIMARY KEY,
  project_version_id TEXT NOT NULL UNIQUE REFERENCES project_version(project_version_id),
  request_effective_at TEXT NOT NULL,
  request_scope_type TEXT NOT NULL CHECK (request_scope_type IN ('GLOBAL', 'OEM')),
  request_owner_oem_id TEXT NULL,
  request_province_object_id TEXT NOT NULL,
  request_city_object_id TEXT NULL,
  request_county_object_id TEXT NULL,
  request_grid_area_object_id TEXT NULL,
  request_price_area_object_id TEXT NULL,
  result_effective_at TEXT NOT NULL,
  result_scope_type TEXT NOT NULL CHECK (result_scope_type IN ('GLOBAL', 'OEM')),
  result_owner_oem_id TEXT NULL,
  province_object_id TEXT NULL,
  province_release_id TEXT NULL,
  province_version INTEGER NULL,
  province_origin TEXT NULL,
  province_relation_release_id TEXT NULL,
  city_object_id TEXT NULL,
  city_release_id TEXT NULL,
  city_version INTEGER NULL,
  city_origin TEXT NULL,
  city_relation_release_id TEXT NULL,
  county_object_id TEXT NULL,
  county_release_id TEXT NULL,
  county_version INTEGER NULL,
  county_origin TEXT NULL,
  county_relation_release_id TEXT NULL,
  grid_object_id TEXT NULL,
  grid_release_id TEXT NULL,
  grid_version INTEGER NULL,
  grid_origin TEXT NULL,
  grid_relation_release_id TEXT NULL,
  price_object_id TEXT NULL,
  price_release_id TEXT NULL,
  price_version INTEGER NULL,
  price_origin TEXT NULL,
  price_relation_release_id TEXT NULL,
  saved_at TEXT NOT NULL,
  CONSTRAINT project_location_snapshot_id_uuid_ck CHECK (
    length(location_snapshot_id) = 36
    AND lower(location_snapshot_id) = location_snapshot_id
    AND substr(location_snapshot_id, 9, 1) = '-'
    AND substr(location_snapshot_id, 14, 1) = '-'
    AND substr(location_snapshot_id, 19, 1) = '-'
    AND substr(location_snapshot_id, 24, 1) = '-'
    AND replace(location_snapshot_id, '-', '') NOT GLOB '*[^0-9a-f]*'
  ),
  CONSTRAINT project_location_request_ids_uuid_ck CHECK (
    (length(project_version_id) = 36 AND lower(project_version_id) = project_version_id
      AND substr(project_version_id, 9, 1) = '-' AND substr(project_version_id, 14, 1) = '-'
      AND substr(project_version_id, 19, 1) = '-' AND substr(project_version_id, 24, 1) = '-'
      AND replace(project_version_id, '-', '') NOT GLOB '*[^0-9a-f]*')
    AND (request_owner_oem_id IS NULL OR
      (length(request_owner_oem_id) = 36 AND lower(request_owner_oem_id) = request_owner_oem_id
        AND substr(request_owner_oem_id, 9, 1) = '-' AND substr(request_owner_oem_id, 14, 1) = '-'
        AND substr(request_owner_oem_id, 19, 1) = '-' AND substr(request_owner_oem_id, 24, 1) = '-'
        AND replace(request_owner_oem_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (length(request_province_object_id) = 36 AND lower(request_province_object_id) = request_province_object_id
      AND substr(request_province_object_id, 9, 1) = '-' AND substr(request_province_object_id, 14, 1) = '-'
      AND substr(request_province_object_id, 19, 1) = '-' AND substr(request_province_object_id, 24, 1) = '-'
      AND replace(request_province_object_id, '-', '') NOT GLOB '*[^0-9a-f]*')
    AND (request_city_object_id IS NULL OR
      (length(request_city_object_id) = 36 AND lower(request_city_object_id) = request_city_object_id
        AND substr(request_city_object_id, 9, 1) = '-' AND substr(request_city_object_id, 14, 1) = '-'
        AND substr(request_city_object_id, 19, 1) = '-' AND substr(request_city_object_id, 24, 1) = '-'
        AND replace(request_city_object_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (request_county_object_id IS NULL OR
      (length(request_county_object_id) = 36 AND lower(request_county_object_id) = request_county_object_id
        AND substr(request_county_object_id, 9, 1) = '-' AND substr(request_county_object_id, 14, 1) = '-'
        AND substr(request_county_object_id, 19, 1) = '-' AND substr(request_county_object_id, 24, 1) = '-'
        AND replace(request_county_object_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (request_grid_area_object_id IS NULL OR
      (length(request_grid_area_object_id) = 36 AND lower(request_grid_area_object_id) = request_grid_area_object_id
        AND substr(request_grid_area_object_id, 9, 1) = '-' AND substr(request_grid_area_object_id, 14, 1) = '-'
        AND substr(request_grid_area_object_id, 19, 1) = '-' AND substr(request_grid_area_object_id, 24, 1) = '-'
        AND replace(request_grid_area_object_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (request_price_area_object_id IS NULL OR
      (length(request_price_area_object_id) = 36 AND lower(request_price_area_object_id) = request_price_area_object_id
        AND substr(request_price_area_object_id, 9, 1) = '-' AND substr(request_price_area_object_id, 14, 1) = '-'
        AND substr(request_price_area_object_id, 19, 1) = '-' AND substr(request_price_area_object_id, 24, 1) = '-'
        AND replace(request_price_area_object_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
  ),
  CONSTRAINT project_location_result_ids_uuid_ck CHECK (
    (result_owner_oem_id IS NULL OR
      (length(result_owner_oem_id) = 36 AND lower(result_owner_oem_id) = result_owner_oem_id
        AND substr(result_owner_oem_id, 9, 1) = '-' AND substr(result_owner_oem_id, 14, 1) = '-'
        AND substr(result_owner_oem_id, 19, 1) = '-' AND substr(result_owner_oem_id, 24, 1) = '-'
        AND replace(result_owner_oem_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (province_object_id IS NULL OR
      (length(province_object_id) = 36 AND lower(province_object_id) = province_object_id
        AND substr(province_object_id, 9, 1) = '-' AND substr(province_object_id, 14, 1) = '-'
        AND substr(province_object_id, 19, 1) = '-' AND substr(province_object_id, 24, 1) = '-'
        AND replace(province_object_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (province_release_id IS NULL OR
      (length(province_release_id) = 36 AND lower(province_release_id) = province_release_id
        AND substr(province_release_id, 9, 1) = '-' AND substr(province_release_id, 14, 1) = '-'
        AND substr(province_release_id, 19, 1) = '-' AND substr(province_release_id, 24, 1) = '-'
        AND replace(province_release_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (province_relation_release_id IS NULL OR
      (length(province_relation_release_id) = 36 AND lower(province_relation_release_id) = province_relation_release_id
        AND substr(province_relation_release_id, 9, 1) = '-' AND substr(province_relation_release_id, 14, 1) = '-'
        AND substr(province_relation_release_id, 19, 1) = '-' AND substr(province_relation_release_id, 24, 1) = '-'
        AND replace(province_relation_release_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (city_object_id IS NULL OR
      (length(city_object_id) = 36 AND lower(city_object_id) = city_object_id
        AND substr(city_object_id, 9, 1) = '-' AND substr(city_object_id, 14, 1) = '-'
        AND substr(city_object_id, 19, 1) = '-' AND substr(city_object_id, 24, 1) = '-'
        AND replace(city_object_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (city_release_id IS NULL OR
      (length(city_release_id) = 36 AND lower(city_release_id) = city_release_id
        AND substr(city_release_id, 9, 1) = '-' AND substr(city_release_id, 14, 1) = '-'
        AND substr(city_release_id, 19, 1) = '-' AND substr(city_release_id, 24, 1) = '-'
        AND replace(city_release_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (city_relation_release_id IS NULL OR
      (length(city_relation_release_id) = 36 AND lower(city_relation_release_id) = city_relation_release_id
        AND substr(city_relation_release_id, 9, 1) = '-' AND substr(city_relation_release_id, 14, 1) = '-'
        AND substr(city_relation_release_id, 19, 1) = '-' AND substr(city_relation_release_id, 24, 1) = '-'
        AND replace(city_relation_release_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (county_object_id IS NULL OR
      (length(county_object_id) = 36 AND lower(county_object_id) = county_object_id
        AND substr(county_object_id, 9, 1) = '-' AND substr(county_object_id, 14, 1) = '-'
        AND substr(county_object_id, 19, 1) = '-' AND substr(county_object_id, 24, 1) = '-'
        AND replace(county_object_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (county_release_id IS NULL OR
      (length(county_release_id) = 36 AND lower(county_release_id) = county_release_id
        AND substr(county_release_id, 9, 1) = '-' AND substr(county_release_id, 14, 1) = '-'
        AND substr(county_release_id, 19, 1) = '-' AND substr(county_release_id, 24, 1) = '-'
        AND replace(county_release_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (county_relation_release_id IS NULL OR
      (length(county_relation_release_id) = 36 AND lower(county_relation_release_id) = county_relation_release_id
        AND substr(county_relation_release_id, 9, 1) = '-' AND substr(county_relation_release_id, 14, 1) = '-'
        AND substr(county_relation_release_id, 19, 1) = '-' AND substr(county_relation_release_id, 24, 1) = '-'
        AND replace(county_relation_release_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (grid_object_id IS NULL OR
      (length(grid_object_id) = 36 AND lower(grid_object_id) = grid_object_id
        AND substr(grid_object_id, 9, 1) = '-' AND substr(grid_object_id, 14, 1) = '-'
        AND substr(grid_object_id, 19, 1) = '-' AND substr(grid_object_id, 24, 1) = '-'
        AND replace(grid_object_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (grid_release_id IS NULL OR
      (length(grid_release_id) = 36 AND lower(grid_release_id) = grid_release_id
        AND substr(grid_release_id, 9, 1) = '-' AND substr(grid_release_id, 14, 1) = '-'
        AND substr(grid_release_id, 19, 1) = '-' AND substr(grid_release_id, 24, 1) = '-'
        AND replace(grid_release_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (grid_relation_release_id IS NULL OR
      (length(grid_relation_release_id) = 36 AND lower(grid_relation_release_id) = grid_relation_release_id
        AND substr(grid_relation_release_id, 9, 1) = '-' AND substr(grid_relation_release_id, 14, 1) = '-'
        AND substr(grid_relation_release_id, 19, 1) = '-' AND substr(grid_relation_release_id, 24, 1) = '-'
        AND replace(grid_relation_release_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (price_object_id IS NULL OR
      (length(price_object_id) = 36 AND lower(price_object_id) = price_object_id
        AND substr(price_object_id, 9, 1) = '-' AND substr(price_object_id, 14, 1) = '-'
        AND substr(price_object_id, 19, 1) = '-' AND substr(price_object_id, 24, 1) = '-'
        AND replace(price_object_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (price_release_id IS NULL OR
      (length(price_release_id) = 36 AND lower(price_release_id) = price_release_id
        AND substr(price_release_id, 9, 1) = '-' AND substr(price_release_id, 14, 1) = '-'
        AND substr(price_release_id, 19, 1) = '-' AND substr(price_release_id, 24, 1) = '-'
        AND replace(price_release_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (price_relation_release_id IS NULL OR
      (length(price_relation_release_id) = 36 AND lower(price_relation_release_id) = price_relation_release_id
        AND substr(price_relation_release_id, 9, 1) = '-' AND substr(price_relation_release_id, 14, 1) = '-'
        AND substr(price_relation_release_id, 19, 1) = '-' AND substr(price_relation_release_id, 24, 1) = '-'
        AND replace(price_relation_release_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
  ),
  CONSTRAINT project_location_request_scope_owner_ck CHECK (
    (request_scope_type = 'GLOBAL' AND request_owner_oem_id IS NULL)
    OR (request_scope_type = 'OEM' AND request_owner_oem_id IS NOT NULL)
  ),
  CONSTRAINT project_location_result_scope_owner_ck CHECK (
    (result_scope_type = 'GLOBAL' AND result_owner_oem_id IS NULL)
    OR (result_scope_type = 'OEM' AND result_owner_oem_id IS NOT NULL)
  ),
  CONSTRAINT project_location_time_ck CHECK (
    request_effective_at GLOB '????-??-??T??:??:??*Z'
    AND datetime(request_effective_at) IS NOT NULL
    AND result_effective_at GLOB '????-??-??T??:??:??*Z'
    AND datetime(result_effective_at) IS NOT NULL
    AND saved_at GLOB '????-??-??T??:??:??*Z'
    AND datetime(saved_at) IS NOT NULL
  ),
  CONSTRAINT project_location_province_shape_ck CHECK (
    (province_object_id IS NULL AND province_release_id IS NULL
      AND province_version IS NULL AND province_origin IS NULL
      AND province_relation_release_id IS NULL)
    OR (province_object_id IS NOT NULL AND province_release_id IS NOT NULL
      AND province_version > 0
      AND province_origin IN ('USER', 'SYSTEM_DEFAULT', 'SYSTEM_UNIQUE_MATCH'))
  ),
  CONSTRAINT project_location_city_shape_ck CHECK (
    (city_object_id IS NULL AND city_release_id IS NULL
      AND city_version IS NULL AND city_origin IS NULL
      AND city_relation_release_id IS NULL)
    OR (city_object_id IS NOT NULL AND city_release_id IS NOT NULL
      AND city_version > 0
      AND city_origin IN ('USER', 'SYSTEM_DEFAULT', 'SYSTEM_UNIQUE_MATCH'))
  ),
  CONSTRAINT project_location_county_shape_ck CHECK (
    (county_object_id IS NULL AND county_release_id IS NULL
      AND county_version IS NULL AND county_origin IS NULL
      AND county_relation_release_id IS NULL)
    OR (county_object_id IS NOT NULL AND county_release_id IS NOT NULL
      AND county_version > 0
      AND county_origin IN ('USER', 'SYSTEM_DEFAULT', 'SYSTEM_UNIQUE_MATCH'))
  ),
  CONSTRAINT project_location_grid_shape_ck CHECK (
    (grid_object_id IS NULL AND grid_release_id IS NULL
      AND grid_version IS NULL AND grid_origin IS NULL
      AND grid_relation_release_id IS NULL)
    OR (grid_object_id IS NOT NULL AND grid_release_id IS NOT NULL
      AND grid_version > 0
      AND grid_origin IN ('USER', 'SYSTEM_DEFAULT', 'SYSTEM_UNIQUE_MATCH'))
  ),
  CONSTRAINT project_location_price_shape_ck CHECK (
    (price_object_id IS NULL AND price_release_id IS NULL
      AND price_version IS NULL AND price_origin IS NULL
      AND price_relation_release_id IS NULL)
    OR (price_object_id IS NOT NULL AND price_release_id IS NOT NULL
      AND price_version > 0
      AND price_origin IN ('USER', 'SYSTEM_DEFAULT', 'SYSTEM_UNIQUE_MATCH'))
  )
);

CREATE TRIGGER project_location_snapshot_consistency_insert
BEFORE INSERT ON project_location_snapshot
BEGIN
  SELECT CASE
    WHEN NEW.request_effective_at <> NEW.result_effective_at
      OR NEW.request_scope_type <> NEW.result_scope_type
      OR NEW.request_owner_oem_id IS NOT NEW.result_owner_oem_id
    THEN RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_REQUEST_RESULT_MISMATCH')
  END;
  SELECT CASE
    WHEN NEW.province_origin = 'USER'
      AND NEW.province_object_id <> NEW.request_province_object_id
    THEN RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_USER_SELECTION_MISMATCH')
  END;
  SELECT CASE
    WHEN NEW.city_origin = 'USER'
      AND (NEW.request_city_object_id IS NULL
        OR NEW.city_object_id <> NEW.request_city_object_id)
    THEN RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_USER_SELECTION_MISMATCH')
  END;
  SELECT CASE
    WHEN NEW.county_origin = 'USER'
      AND (NEW.request_county_object_id IS NULL
        OR NEW.county_object_id <> NEW.request_county_object_id)
    THEN RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_USER_SELECTION_MISMATCH')
  END;
  SELECT CASE
    WHEN NEW.grid_origin = 'USER'
      AND (NEW.request_grid_area_object_id IS NULL
        OR NEW.grid_object_id <> NEW.request_grid_area_object_id)
    THEN RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_USER_SELECTION_MISMATCH')
  END;
  SELECT CASE
    WHEN NEW.price_origin = 'USER'
      AND (NEW.request_price_area_object_id IS NULL
        OR NEW.price_object_id <> NEW.request_price_area_object_id)
    THEN RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_USER_SELECTION_MISMATCH')
  END;
END;

CREATE TABLE project_location_resource_snapshot (
  location_snapshot_id TEXT NOT NULL REFERENCES project_location_snapshot(location_snapshot_id),
  resource_type_code TEXT NOT NULL,
  request_binding_object_id TEXT NULL,
  binding_object_id TEXT NOT NULL,
  binding_release_id TEXT NOT NULL,
  binding_version INTEGER NOT NULL CHECK (binding_version > 0),
  origin TEXT NOT NULL
    CHECK (origin IN ('USER', 'SYSTEM_DEFAULT', 'SYSTEM_UNIQUE_MATCH')),
  target_type TEXT NOT NULL
    CHECK (target_type IN ('REPRESENTATIVE_LOCATION', 'RESOURCE_AREA')),
  locator TEXT NULL,
  resource_area_object_id TEXT NULL,
  resource_area_release_id TEXT NULL,
  PRIMARY KEY (location_snapshot_id, resource_type_code),
  CONSTRAINT project_location_resource_code_ck CHECK (
    length(resource_type_code) BETWEEN 2 AND 64
    AND resource_type_code GLOB '[A-Z]*'
      AND resource_type_code NOT GLOB '*[^A-Z0-9_]*'
  ),
  CONSTRAINT project_location_resource_ids_uuid_ck CHECK (
    (length(location_snapshot_id) = 36 AND lower(location_snapshot_id) = location_snapshot_id
      AND substr(location_snapshot_id, 9, 1) = '-' AND substr(location_snapshot_id, 14, 1) = '-'
      AND substr(location_snapshot_id, 19, 1) = '-' AND substr(location_snapshot_id, 24, 1) = '-'
      AND replace(location_snapshot_id, '-', '') NOT GLOB '*[^0-9a-f]*')
    AND (request_binding_object_id IS NULL OR
      (length(request_binding_object_id) = 36 AND lower(request_binding_object_id) = request_binding_object_id
        AND substr(request_binding_object_id, 9, 1) = '-' AND substr(request_binding_object_id, 14, 1) = '-'
        AND substr(request_binding_object_id, 19, 1) = '-' AND substr(request_binding_object_id, 24, 1) = '-'
        AND replace(request_binding_object_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (length(binding_object_id) = 36 AND lower(binding_object_id) = binding_object_id
      AND substr(binding_object_id, 9, 1) = '-' AND substr(binding_object_id, 14, 1) = '-'
      AND substr(binding_object_id, 19, 1) = '-' AND substr(binding_object_id, 24, 1) = '-'
      AND replace(binding_object_id, '-', '') NOT GLOB '*[^0-9a-f]*')
    AND (length(binding_release_id) = 36 AND lower(binding_release_id) = binding_release_id
      AND substr(binding_release_id, 9, 1) = '-' AND substr(binding_release_id, 14, 1) = '-'
      AND substr(binding_release_id, 19, 1) = '-' AND substr(binding_release_id, 24, 1) = '-'
      AND replace(binding_release_id, '-', '') NOT GLOB '*[^0-9a-f]*')
    AND (resource_area_object_id IS NULL OR
      (length(resource_area_object_id) = 36 AND lower(resource_area_object_id) = resource_area_object_id
        AND substr(resource_area_object_id, 9, 1) = '-' AND substr(resource_area_object_id, 14, 1) = '-'
        AND substr(resource_area_object_id, 19, 1) = '-' AND substr(resource_area_object_id, 24, 1) = '-'
        AND replace(resource_area_object_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (resource_area_release_id IS NULL OR
      (length(resource_area_release_id) = 36 AND lower(resource_area_release_id) = resource_area_release_id
        AND substr(resource_area_release_id, 9, 1) = '-' AND substr(resource_area_release_id, 14, 1) = '-'
        AND substr(resource_area_release_id, 19, 1) = '-' AND substr(resource_area_release_id, 24, 1) = '-'
        AND replace(resource_area_release_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
  ),
  CONSTRAINT project_location_resource_target_ck CHECK (
    (target_type = 'REPRESENTATIVE_LOCATION'
      AND locator IS NOT NULL AND trim(locator) <> ''
      AND resource_area_object_id IS NULL
      AND resource_area_release_id IS NULL)
    OR
    (target_type = 'RESOURCE_AREA'
      AND locator IS NULL
      AND resource_area_object_id IS NOT NULL
      AND resource_area_release_id IS NOT NULL)
  )
);

CREATE TRIGGER project_location_resource_consistency_insert
BEFORE INSERT ON project_location_resource_snapshot
BEGIN
  SELECT CASE
    WHEN NEW.origin = 'USER'
      AND (NEW.request_binding_object_id IS NULL
        OR NEW.request_binding_object_id <> NEW.binding_object_id)
    THEN RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_RESOURCE_USER_SELECTION_MISMATCH')
  END;
END;

CREATE TABLE project_location_issue (
  issue_row_id INTEGER PRIMARY KEY,
  location_snapshot_id TEXT NOT NULL REFERENCES project_location_snapshot(location_snapshot_id),
  issue_order INTEGER NOT NULL CHECK (issue_order >= 0),
  contract_version TEXT NOT NULL CHECK (contract_version = '1.0.0'),
  code TEXT NOT NULL CHECK (code IN (
    'SCHEMA_INVALID', 'SCOPE_OWNER_MISMATCH', 'VERSION_CONFLICT',
    'ILLEGAL_STATE_TRANSITION', 'PUBLISHED_RELEASE_IMMUTABLE',
    'SOURCE_REQUIRED', 'NO_EFFECTIVE_RELEASE', 'COVERAGE_INSUFFICIENT',
    'AMBIGUOUS_MATCH', 'REGION_GRID_INCOMPATIBLE',
    'CONTRACT_VERSION_INCOMPATIBLE'
  )),
  message TEXT NOT NULL CHECK (trim(message) <> ''),
  category_code TEXT NULL,
  field_path TEXT NULL CHECK (field_path IS NULL OR field_path GLOB '/*'),
  scope_type TEXT NULL CHECK (scope_type IS NULL OR scope_type IN ('GLOBAL', 'OEM')),
  owner_oem_id TEXT NULL,
  coverage_requested_from TEXT NULL,
  coverage_requested_to TEXT NULL,
  coverage_available_from TEXT NULL,
  coverage_available_to TEXT NULL,
  trace_id TEXT NULL,
  UNIQUE (location_snapshot_id, issue_order),
  CONSTRAINT project_location_issue_category_ck CHECK (
    category_code IS NULL
    OR (length(category_code) BETWEEN 2 AND 64
      AND category_code GLOB '[A-Z]*'
      AND category_code NOT GLOB '*[^A-Z0-9_]*')
  ),
  CONSTRAINT project_location_issue_scope_ck CHECK (
    (scope_type IS NULL AND owner_oem_id IS NULL)
    OR (scope_type = 'GLOBAL' AND owner_oem_id IS NULL)
    OR (scope_type = 'OEM' AND owner_oem_id IS NOT NULL)
  ),
  CONSTRAINT project_location_issue_ids_uuid_ck CHECK (
    (length(location_snapshot_id) = 36 AND lower(location_snapshot_id) = location_snapshot_id
      AND substr(location_snapshot_id, 9, 1) = '-' AND substr(location_snapshot_id, 14, 1) = '-'
      AND substr(location_snapshot_id, 19, 1) = '-' AND substr(location_snapshot_id, 24, 1) = '-'
      AND replace(location_snapshot_id, '-', '') NOT GLOB '*[^0-9a-f]*')
    AND (owner_oem_id IS NULL OR
      (length(owner_oem_id) = 36 AND lower(owner_oem_id) = owner_oem_id
        AND substr(owner_oem_id, 9, 1) = '-' AND substr(owner_oem_id, 14, 1) = '-'
        AND substr(owner_oem_id, 19, 1) = '-' AND substr(owner_oem_id, 24, 1) = '-'
        AND replace(owner_oem_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (trace_id IS NULL OR
      (length(trace_id) = 36 AND lower(trace_id) = trace_id
        AND substr(trace_id, 9, 1) = '-' AND substr(trace_id, 14, 1) = '-'
        AND substr(trace_id, 19, 1) = '-' AND substr(trace_id, 24, 1) = '-'
        AND replace(trace_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
  ),
  CONSTRAINT project_location_issue_time_ck CHECK (
    (coverage_requested_from IS NULL OR
      (coverage_requested_from GLOB '????-??-??T??:??:??*Z' AND datetime(coverage_requested_from) IS NOT NULL))
    AND (coverage_requested_to IS NULL OR
      (coverage_requested_to GLOB '????-??-??T??:??:??*Z' AND datetime(coverage_requested_to) IS NOT NULL))
    AND (coverage_available_from IS NULL OR
      (coverage_available_from GLOB '????-??-??T??:??:??*Z' AND datetime(coverage_available_from) IS NOT NULL))
    AND (coverage_available_to IS NULL OR
      (coverage_available_to GLOB '????-??-??T??:??:??*Z' AND datetime(coverage_available_to) IS NOT NULL))
  )
);

CREATE TABLE project_location_issue_detail (
  issue_row_id INTEGER NOT NULL REFERENCES project_location_issue(issue_row_id),
  detail_order INTEGER NOT NULL CHECK (detail_order >= 0),
  code TEXT NOT NULL CHECK (trim(code) <> ''),
  message TEXT NOT NULL CHECK (trim(message) <> ''),
  field_path TEXT NULL CHECK (field_path IS NULL OR field_path GLOB '/*'),
  PRIMARY KEY (issue_row_id, detail_order)
);

CREATE TABLE project_data_choice (
  choice_id TEXT PRIMARY KEY,
  project_version_id TEXT NOT NULL REFERENCES project_version(project_version_id),
  category_code TEXT NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('GLOBAL', 'OEM')),
  owner_oem_id TEXT NULL,
  object_id TEXT NOT NULL,
  release_id TEXT NOT NULL,
  origin TEXT NOT NULL
    CHECK (origin IN ('USER', 'SYSTEM_DEFAULT', 'SYSTEM_UNIQUE_MATCH')),
  coverage_valid_from TEXT NULL,
  coverage_valid_to TEXT NULL,
  local_copy_ref TEXT NULL CHECK (local_copy_ref IS NULL OR trim(local_copy_ref) <> ''),
  selected_at TEXT NOT NULL
    CHECK (selected_at GLOB '????-??-??T??:??:??*Z' AND datetime(selected_at) IS NOT NULL),
  CONSTRAINT project_data_choice_scope_owner_ck CHECK (
    (scope_type = 'GLOBAL' AND owner_oem_id IS NULL)
    OR (scope_type = 'OEM' AND owner_oem_id IS NOT NULL)
  ),
  CONSTRAINT project_data_choice_category_ck CHECK (
    length(category_code) BETWEEN 2 AND 64
    AND category_code GLOB '[A-Z]*'
      AND category_code NOT GLOB '*[^A-Z0-9_]*'
  ),
  CONSTRAINT project_data_choice_ids_uuid_ck CHECK (
    (length(choice_id) = 36 AND lower(choice_id) = choice_id
      AND substr(choice_id, 9, 1) = '-' AND substr(choice_id, 14, 1) = '-'
      AND substr(choice_id, 19, 1) = '-' AND substr(choice_id, 24, 1) = '-'
      AND replace(choice_id, '-', '') NOT GLOB '*[^0-9a-f]*')
    AND (length(project_version_id) = 36 AND lower(project_version_id) = project_version_id
      AND substr(project_version_id, 9, 1) = '-' AND substr(project_version_id, 14, 1) = '-'
      AND substr(project_version_id, 19, 1) = '-' AND substr(project_version_id, 24, 1) = '-'
      AND replace(project_version_id, '-', '') NOT GLOB '*[^0-9a-f]*')
    AND (owner_oem_id IS NULL OR
      (length(owner_oem_id) = 36 AND lower(owner_oem_id) = owner_oem_id
        AND substr(owner_oem_id, 9, 1) = '-' AND substr(owner_oem_id, 14, 1) = '-'
        AND substr(owner_oem_id, 19, 1) = '-' AND substr(owner_oem_id, 24, 1) = '-'
        AND replace(owner_oem_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (length(object_id) = 36 AND lower(object_id) = object_id
      AND substr(object_id, 9, 1) = '-' AND substr(object_id, 14, 1) = '-'
      AND substr(object_id, 19, 1) = '-' AND substr(object_id, 24, 1) = '-'
      AND replace(object_id, '-', '') NOT GLOB '*[^0-9a-f]*')
    AND (length(release_id) = 36 AND lower(release_id) = release_id
      AND substr(release_id, 9, 1) = '-' AND substr(release_id, 14, 1) = '-'
      AND substr(release_id, 19, 1) = '-' AND substr(release_id, 24, 1) = '-'
      AND replace(release_id, '-', '') NOT GLOB '*[^0-9a-f]*')
  ),
  CONSTRAINT project_data_choice_coverage_time_ck CHECK (
    (coverage_valid_from IS NULL OR
      (coverage_valid_from GLOB '????-??-??T??:??:??*Z' AND datetime(coverage_valid_from) IS NOT NULL))
    AND (coverage_valid_to IS NULL OR
      (coverage_valid_to GLOB '????-??-??T??:??:??*Z' AND datetime(coverage_valid_to) IS NOT NULL))
  ),
  CONSTRAINT project_data_choice_coverage_ck CHECK (
    coverage_valid_from IS NULL
    OR coverage_valid_to IS NULL
    OR coverage_valid_from < coverage_valid_to
  )
);

CREATE TABLE project_data_snapshot (
  snapshot_id TEXT PRIMARY KEY,
  project_version_id TEXT NOT NULL REFERENCES project_version(project_version_id),
  location_snapshot_id TEXT NOT NULL REFERENCES project_location_snapshot(location_snapshot_id),
  assembled_at TEXT NOT NULL
    CHECK (assembled_at GLOB '????-??-??T??:??:??*Z' AND datetime(assembled_at) IS NOT NULL),
  CONSTRAINT project_data_snapshot_id_uuid_ck CHECK (
    length(snapshot_id) = 36 AND lower(snapshot_id) = snapshot_id
      AND substr(snapshot_id, 9, 1) = '-' AND substr(snapshot_id, 14, 1) = '-'
      AND substr(snapshot_id, 19, 1) = '-' AND substr(snapshot_id, 24, 1) = '-'
      AND replace(snapshot_id, '-', '') NOT GLOB '*[^0-9a-f]*'
  ),
  CONSTRAINT project_data_snapshot_refs_uuid_ck CHECK (
    length(project_version_id) = 36 AND lower(project_version_id) = project_version_id
      AND substr(project_version_id, 9, 1) = '-' AND substr(project_version_id, 14, 1) = '-'
      AND substr(project_version_id, 19, 1) = '-' AND substr(project_version_id, 24, 1) = '-'
      AND replace(project_version_id, '-', '') NOT GLOB '*[^0-9a-f]*'
    AND length(location_snapshot_id) = 36 AND lower(location_snapshot_id) = location_snapshot_id
      AND substr(location_snapshot_id, 9, 1) = '-' AND substr(location_snapshot_id, 14, 1) = '-'
      AND substr(location_snapshot_id, 19, 1) = '-' AND substr(location_snapshot_id, 24, 1) = '-'
      AND replace(location_snapshot_id, '-', '') NOT GLOB '*[^0-9a-f]*'
  )
);

CREATE TRIGGER project_data_snapshot_consistency_insert
BEFORE INSERT ON project_data_snapshot
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1
      FROM project_location_snapshot
      WHERE location_snapshot_id = NEW.location_snapshot_id
        AND project_version_id = NEW.project_version_id
    )
    THEN RAISE(ABORT, 'LOCAL_PROJECT_SNAPSHOT_LOCATION_VERSION_MISMATCH')
  END;
END;

CREATE TABLE project_data_snapshot_item (
  snapshot_item_id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL REFERENCES project_data_snapshot(snapshot_id),
  choice_id TEXT NOT NULL REFERENCES project_data_choice(choice_id),
  category_code TEXT NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('GLOBAL', 'OEM')),
  owner_oem_id TEXT NULL,
  object_id TEXT NOT NULL,
  release_id TEXT NOT NULL,
  coverage_valid_from TEXT NULL,
  coverage_valid_to TEXT NULL,
  local_copy_ref TEXT NOT NULL
    CONSTRAINT project_data_snapshot_item_local_copy_ck CHECK (trim(local_copy_ref) <> ''),
  UNIQUE (snapshot_id, choice_id),
  CONSTRAINT project_data_snapshot_item_scope_owner_ck CHECK (
    (scope_type = 'GLOBAL' AND owner_oem_id IS NULL)
    OR (scope_type = 'OEM' AND owner_oem_id IS NOT NULL)
  ),
  CONSTRAINT project_data_snapshot_item_category_ck CHECK (
    length(category_code) BETWEEN 2 AND 64
    AND category_code GLOB '[A-Z]*'
      AND category_code NOT GLOB '*[^A-Z0-9_]*'
  ),
  CONSTRAINT project_data_snapshot_item_ids_uuid_ck CHECK (
    (length(snapshot_item_id) = 36 AND lower(snapshot_item_id) = snapshot_item_id
      AND substr(snapshot_item_id, 9, 1) = '-' AND substr(snapshot_item_id, 14, 1) = '-'
      AND substr(snapshot_item_id, 19, 1) = '-' AND substr(snapshot_item_id, 24, 1) = '-'
      AND replace(snapshot_item_id, '-', '') NOT GLOB '*[^0-9a-f]*')
    AND (length(snapshot_id) = 36 AND lower(snapshot_id) = snapshot_id
      AND substr(snapshot_id, 9, 1) = '-' AND substr(snapshot_id, 14, 1) = '-'
      AND substr(snapshot_id, 19, 1) = '-' AND substr(snapshot_id, 24, 1) = '-'
      AND replace(snapshot_id, '-', '') NOT GLOB '*[^0-9a-f]*')
    AND (length(choice_id) = 36 AND lower(choice_id) = choice_id
      AND substr(choice_id, 9, 1) = '-' AND substr(choice_id, 14, 1) = '-'
      AND substr(choice_id, 19, 1) = '-' AND substr(choice_id, 24, 1) = '-'
      AND replace(choice_id, '-', '') NOT GLOB '*[^0-9a-f]*')
    AND (owner_oem_id IS NULL OR
      (length(owner_oem_id) = 36 AND lower(owner_oem_id) = owner_oem_id
        AND substr(owner_oem_id, 9, 1) = '-' AND substr(owner_oem_id, 14, 1) = '-'
        AND substr(owner_oem_id, 19, 1) = '-' AND substr(owner_oem_id, 24, 1) = '-'
        AND replace(owner_oem_id, '-', '') NOT GLOB '*[^0-9a-f]*'))
    AND (length(object_id) = 36 AND lower(object_id) = object_id
      AND substr(object_id, 9, 1) = '-' AND substr(object_id, 14, 1) = '-'
      AND substr(object_id, 19, 1) = '-' AND substr(object_id, 24, 1) = '-'
      AND replace(object_id, '-', '') NOT GLOB '*[^0-9a-f]*')
    AND (length(release_id) = 36 AND lower(release_id) = release_id
      AND substr(release_id, 9, 1) = '-' AND substr(release_id, 14, 1) = '-'
      AND substr(release_id, 19, 1) = '-' AND substr(release_id, 24, 1) = '-'
      AND replace(release_id, '-', '') NOT GLOB '*[^0-9a-f]*')
  ),
  CONSTRAINT project_data_snapshot_item_coverage_time_ck CHECK (
    (coverage_valid_from IS NULL OR
      (coverage_valid_from GLOB '????-??-??T??:??:??*Z' AND datetime(coverage_valid_from) IS NOT NULL))
    AND (coverage_valid_to IS NULL OR
      (coverage_valid_to GLOB '????-??-??T??:??:??*Z' AND datetime(coverage_valid_to) IS NOT NULL))
  ),
  CONSTRAINT project_data_snapshot_item_coverage_ck CHECK (
    coverage_valid_from IS NULL
    OR coverage_valid_to IS NULL
    OR coverage_valid_from < coverage_valid_to
  )
);

CREATE TRIGGER project_data_snapshot_item_consistency_insert
BEFORE INSERT ON project_data_snapshot_item
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1
      FROM project_data_snapshot AS snapshot
      JOIN project_data_choice AS choice
        ON choice.choice_id = NEW.choice_id
       AND choice.project_version_id = snapshot.project_version_id
      WHERE snapshot.snapshot_id = NEW.snapshot_id
        AND choice.category_code = NEW.category_code
        AND choice.scope_type = NEW.scope_type
        AND choice.owner_oem_id IS NEW.owner_oem_id
        AND choice.object_id = NEW.object_id
        AND choice.release_id = NEW.release_id
        AND choice.coverage_valid_from IS NEW.coverage_valid_from
        AND choice.coverage_valid_to IS NEW.coverage_valid_to
    )
    THEN RAISE(ABORT, 'LOCAL_PROJECT_SNAPSHOT_ITEM_CHOICE_MISMATCH')
  END;
END;

CREATE TRIGGER project_version_update_immutable
BEFORE UPDATE ON project_version
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_VERSION_IMMUTABLE'); END;
CREATE TRIGGER project_version_delete_immutable
BEFORE DELETE ON project_version
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_VERSION_IMMUTABLE'); END;

CREATE TRIGGER project_location_snapshot_update_immutable
BEFORE UPDATE ON project_location_snapshot
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_SNAPSHOT_IMMUTABLE'); END;
CREATE TRIGGER project_location_snapshot_delete_immutable
BEFORE DELETE ON project_location_snapshot
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_SNAPSHOT_IMMUTABLE'); END;

CREATE TRIGGER project_location_resource_update_immutable
BEFORE UPDATE ON project_location_resource_snapshot
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_RESOURCE_IMMUTABLE'); END;
CREATE TRIGGER project_location_resource_delete_immutable
BEFORE DELETE ON project_location_resource_snapshot
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_RESOURCE_IMMUTABLE'); END;

CREATE TRIGGER project_location_issue_update_immutable
BEFORE UPDATE ON project_location_issue
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_ISSUE_IMMUTABLE'); END;
CREATE TRIGGER project_location_issue_delete_immutable
BEFORE DELETE ON project_location_issue
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_ISSUE_IMMUTABLE'); END;

CREATE TRIGGER project_location_issue_detail_update_immutable
BEFORE UPDATE ON project_location_issue_detail
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_ISSUE_DETAIL_IMMUTABLE'); END;
CREATE TRIGGER project_location_issue_detail_delete_immutable
BEFORE DELETE ON project_location_issue_detail
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_LOCATION_ISSUE_DETAIL_IMMUTABLE'); END;

CREATE TRIGGER project_data_choice_update_immutable
BEFORE UPDATE ON project_data_choice
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_DATA_CHOICE_IMMUTABLE'); END;
CREATE TRIGGER project_data_choice_delete_immutable
BEFORE DELETE ON project_data_choice
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_DATA_CHOICE_IMMUTABLE'); END;

CREATE TRIGGER project_data_snapshot_update_immutable
BEFORE UPDATE ON project_data_snapshot
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_DATA_SNAPSHOT_IMMUTABLE'); END;
CREATE TRIGGER project_data_snapshot_delete_immutable
BEFORE DELETE ON project_data_snapshot
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_DATA_SNAPSHOT_IMMUTABLE'); END;

CREATE TRIGGER project_data_snapshot_item_update_immutable
BEFORE UPDATE ON project_data_snapshot_item
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_SNAPSHOT_ITEM_IMMUTABLE'); END;
CREATE TRIGGER project_data_snapshot_item_delete_immutable
BEFORE DELETE ON project_data_snapshot_item
BEGIN SELECT RAISE(ABORT, 'LOCAL_PROJECT_SNAPSHOT_ITEM_IMMUTABLE'); END;

INSERT INTO schema_migration (version)
VALUES ('000001_local_project_initial');

COMMIT;
