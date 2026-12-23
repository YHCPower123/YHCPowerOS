PRAGMA foreign_keys = ON;
BEGIN;
DROP TABLE platform_catalog_active;
DROP TABLE platform_catalog_relation;
DROP INDEX platform_catalog_record_lookup;
DROP TABLE platform_catalog_record;
DROP TABLE platform_catalog_package;
DELETE FROM schema_migration WHERE version = '000004_platform_catalog_replica';
COMMIT;
