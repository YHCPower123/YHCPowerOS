PRAGMA foreign_keys = ON;
BEGIN;

ALTER TABLE platform_catalog_package DROP COLUMN source_issues_complete;
DELETE FROM schema_migration WHERE version = '000009_catalog_source_issues_repair';
COMMIT;
