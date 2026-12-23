PRAGMA foreign_keys = ON;
BEGIN;
CREATE TEMP TABLE business_projection_down_guard (ok INTEGER CHECK (ok = 0));
INSERT INTO business_projection_down_guard
SELECT 1 WHERE EXISTS (SELECT 1 FROM platform_catalog_package WHERE json_extract(manifest_json,'$.projection') IS NOT NULL)
 OR EXISTS (SELECT 1 FROM platform_catalog_record WHERE data_origin_json IS NOT NULL)
 OR EXISTS (SELECT 1 FROM platform_catalog_relation WHERE relation_type='selectionExclusions');
DROP TABLE business_projection_down_guard;
CREATE TABLE platform_catalog_relation_legacy (
 package_id TEXT NOT NULL REFERENCES platform_catalog_package(package_id) ON DELETE CASCADE,
 catalog_type TEXT NOT NULL CHECK (catalog_type IN ('geo-grid','tou-plans')),
 relation_type TEXT NOT NULL CHECK (relation_type IN ('countryTimeZones','sourceMappings','absences','monthlyStops','v4Boundaries')),
 ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
 payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
 PRIMARY KEY (package_id,catalog_type,relation_type,ordinal)
);
INSERT INTO platform_catalog_relation_legacy SELECT * FROM platform_catalog_relation;
DROP TABLE platform_catalog_relation;
ALTER TABLE platform_catalog_relation_legacy RENAME TO platform_catalog_relation;
ALTER TABLE platform_catalog_record DROP COLUMN data_origin_json;
DELETE FROM schema_migration WHERE version='000010_catalog_business_projection';
COMMIT;
