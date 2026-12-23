PRAGMA foreign_keys=ON;
BEGIN;
CREATE TABLE platform_catalog_relation_scope (
 package_id TEXT NOT NULL REFERENCES platform_catalog_package(package_id) ON DELETE CASCADE,
 catalog_type TEXT NOT NULL CHECK (catalog_type IN ('geo-grid','tou-plans')),
 relation_type TEXT NOT NULL CHECK (relation_type IN ('countryTimeZones','sourceMappings','absences','monthlyStops','v4Boundaries','selectionExclusions','residentialGroupBindings')),
 ordinal INTEGER NOT NULL CHECK (ordinal>=0),
 payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
 PRIMARY KEY (package_id,catalog_type,relation_type,ordinal)
);
INSERT INTO platform_catalog_relation_scope SELECT * FROM platform_catalog_relation;
DROP TABLE platform_catalog_relation;
ALTER TABLE platform_catalog_relation_scope RENAME TO platform_catalog_relation;
INSERT INTO schema_migration(version) VALUES('000011_residential_group_geo_scope');
COMMIT;
