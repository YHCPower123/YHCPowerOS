BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM catalog_import_batch)
     OR EXISTS (SELECT 1 FROM catalog_import_candidate)
     OR EXISTS (SELECT 1 FROM catalog_import_event) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_IMPORT_REVIEW_ROLLBACK_REQUIRES_EMPTY_TABLES';
  END IF;
END $$;
DROP TRIGGER IF EXISTS catalog_import_event_append_only_trigger ON catalog_import_event;
DROP FUNCTION IF EXISTS catalog_import_event_append_only();
DROP TABLE IF EXISTS catalog_import_event;
DROP TABLE IF EXISTS catalog_import_candidate;
DROP TABLE IF EXISTS catalog_import_batch;
DELETE FROM schema_migration WHERE version='000005_catalog_import_review';
COMMIT;
