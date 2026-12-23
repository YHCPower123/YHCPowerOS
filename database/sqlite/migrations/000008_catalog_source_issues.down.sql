PRAGMA foreign_keys = ON;
BEGIN;

CREATE TEMP TABLE catalog_source_issues_down_guard (ok INTEGER CHECK (ok = 0));
INSERT INTO catalog_source_issues_down_guard (ok)
SELECT 1 WHERE EXISTS (SELECT 1 FROM platform_catalog_record WHERE source_issues_json IS NOT NULL);
DROP TABLE catalog_source_issues_down_guard;

ALTER TABLE platform_catalog_record DROP COLUMN source_issues_json;
DELETE FROM schema_migration WHERE version = '000008_catalog_source_issues';
COMMIT;
