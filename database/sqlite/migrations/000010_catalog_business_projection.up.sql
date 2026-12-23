PRAGMA foreign_keys = ON;
BEGIN;

ALTER TABLE platform_catalog_record ADD COLUMN data_origin_json TEXT
  CHECK (data_origin_json IS NULL OR json_valid(data_origin_json));
CREATE TABLE platform_catalog_relation_business (
  package_id TEXT NOT NULL REFERENCES platform_catalog_package(package_id) ON DELETE CASCADE,
  catalog_type TEXT NOT NULL CHECK (catalog_type IN ('geo-grid', 'tou-plans')),
  relation_type TEXT NOT NULL CHECK (relation_type IN ('countryTimeZones', 'sourceMappings', 'absences', 'monthlyStops', 'v4Boundaries', 'selectionExclusions')),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  PRIMARY KEY (package_id, catalog_type, relation_type, ordinal)
);
INSERT INTO platform_catalog_relation_business SELECT * FROM platform_catalog_relation;
DROP TABLE platform_catalog_relation;
ALTER TABLE platform_catalog_relation_business RENAME TO platform_catalog_relation;
INSERT INTO schema_migration (version) VALUES ('000010_catalog_business_projection');
COMMIT;
