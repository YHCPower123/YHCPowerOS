BEGIN;

DELETE FROM schema_migration
WHERE version = '000001_catalog_core_initial';
DROP TRIGGER catalog_release_source_guard_trigger ON catalog_release_source;
DROP FUNCTION catalog_release_source_guard();
DROP TRIGGER catalog_release_guard_trigger ON catalog_release;
DROP FUNCTION catalog_release_guard();
DROP TRIGGER catalog_object_immutable_trigger ON catalog_object;
DROP FUNCTION catalog_object_immutable();
DROP TABLE catalog_release_source;
DROP TABLE catalog_release;
DROP TABLE catalog_object;
DROP TABLE schema_migration;

COMMIT;
