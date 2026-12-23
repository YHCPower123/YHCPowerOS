PRAGMA foreign_keys=ON;
BEGIN;
-- Preserve immutable installed package bytes; do not drop their relationship.
CREATE TEMP TABLE residential_scope_down_guard(ok INTEGER CHECK(ok=0));
INSERT INTO residential_scope_down_guard SELECT 1 WHERE EXISTS(SELECT 1 FROM platform_catalog_relation WHERE relation_type='residentialGroupBindings');
DROP TABLE residential_scope_down_guard;
CREATE TABLE platform_catalog_relation_scope (
 package_id TEXT NOT NULL REFERENCES platform_catalog_package(package_id) ON DELETE CASCADE,
 catalog_type TEXT NOT NULL CHECK (catalog_type IN ('geo-grid','tou-plans')),
 relation_type TEXT NOT NULL CHECK (relation_type IN ('countryTimeZones','sourceMappings','absences','monthlyStops','v4Boundaries','selectionExclusions')),
 ordinal INTEGER NOT NULL CHECK (ordinal>=0),
 payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
 PRIMARY KEY (package_id,catalog_type,relation_type,ordinal)
);
INSERT INTO platform_catalog_relation_scope SELECT * FROM platform_catalog_relation;
DROP TABLE platform_catalog_relation;
ALTER TABLE platform_catalog_relation_scope RENAME TO platform_catalog_relation;
DELETE FROM schema_migration WHERE version='000011_residential_group_geo_scope';
COMMIT;
