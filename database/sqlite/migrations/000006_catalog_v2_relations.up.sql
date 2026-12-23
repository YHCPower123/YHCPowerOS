PRAGMA foreign_keys = ON;
BEGIN;

CREATE TABLE platform_catalog_relation_v2 (
  package_id TEXT NOT NULL REFERENCES platform_catalog_package(package_id) ON DELETE CASCADE,
  catalog_type TEXT NOT NULL CHECK (catalog_type IN ('geo-grid', 'tou-plans')),
  relation_type TEXT NOT NULL CHECK (relation_type IN ('sourceMappings', 'absences', 'monthlyStops', 'v4Boundaries')),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  PRIMARY KEY (package_id, catalog_type, relation_type, ordinal)
);

INSERT INTO platform_catalog_relation_v2 (package_id, catalog_type, relation_type, ordinal, payload_json)
SELECT package_id, catalog_type, relation_type, ordinal, payload_json FROM platform_catalog_relation;
DROP TABLE platform_catalog_relation;
ALTER TABLE platform_catalog_relation_v2 RENAME TO platform_catalog_relation;

INSERT INTO schema_migration (version) VALUES ('000006_catalog_v2_relations');
COMMIT;
