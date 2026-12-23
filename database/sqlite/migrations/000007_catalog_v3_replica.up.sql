PRAGMA foreign_keys = ON;
BEGIN;

CREATE TABLE platform_catalog_record_v3 (
  package_id TEXT NOT NULL REFERENCES platform_catalog_package(package_id) ON DELETE CASCADE,
  catalog_type TEXT NOT NULL CHECK (catalog_type IN ('geo-grid', 'tou-plans', 'proxy-tariffs', 'retail-tou-tariffs')),
  release_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  object_id TEXT NOT NULL,
  category_code TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PUBLISHED', 'INACTIVE')),
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  release_json TEXT NOT NULL CHECK (json_valid(release_json)),
  data_json TEXT NOT NULL CHECK (json_valid(data_json)),
  PRIMARY KEY (package_id, catalog_type, release_id)
);

INSERT INTO platform_catalog_record_v3
  (package_id, catalog_type, release_id, ordinal, object_id, category_code, schema_version, status, valid_from, valid_to, release_json, data_json)
SELECT package_id, catalog_type, release_id, ordinal, object_id, category_code, schema_version, status, valid_from, valid_to, release_json, data_json
FROM platform_catalog_record;
DROP TABLE platform_catalog_record;
ALTER TABLE platform_catalog_record_v3 RENAME TO platform_catalog_record;
CREATE INDEX platform_catalog_record_lookup
  ON platform_catalog_record (package_id, catalog_type, category_code, status, valid_from, valid_to);

CREATE TABLE platform_catalog_relation_v3 (
  package_id TEXT NOT NULL REFERENCES platform_catalog_package(package_id) ON DELETE CASCADE,
  catalog_type TEXT NOT NULL CHECK (catalog_type IN ('geo-grid', 'tou-plans')),
  relation_type TEXT NOT NULL CHECK (relation_type IN ('countryTimeZones', 'sourceMappings', 'absences', 'monthlyStops', 'v4Boundaries')),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  PRIMARY KEY (package_id, catalog_type, relation_type, ordinal)
);

INSERT INTO platform_catalog_relation_v3 (package_id, catalog_type, relation_type, ordinal, payload_json)
SELECT package_id, catalog_type, relation_type, ordinal, payload_json FROM platform_catalog_relation;
DROP TABLE platform_catalog_relation;
ALTER TABLE platform_catalog_relation_v3 RENAME TO platform_catalog_relation;

INSERT INTO schema_migration (version) VALUES ('000007_catalog_v3_replica');
COMMIT;
