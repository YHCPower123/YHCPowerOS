BEGIN;
DROP TRIGGER catalog_current_formal_publish_guard_trigger ON catalog_release;
DROP FUNCTION catalog_current_formal_publish_guard();
DELETE FROM schema_migration WHERE version='000017_current_formal_publication_guard';
COMMIT;
