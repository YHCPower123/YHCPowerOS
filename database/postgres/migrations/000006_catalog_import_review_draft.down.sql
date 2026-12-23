BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM catalog_import_review_draft)
     OR EXISTS (SELECT 1 FROM catalog_import_review_draft_event) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_IMPORT_REVIEW_DRAFT_NOT_EMPTY';
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS catalog_import_review_draft_event_append_only_trigger ON catalog_import_review_draft_event;
DROP FUNCTION IF EXISTS catalog_import_review_draft_event_append_only();
DROP TABLE IF EXISTS catalog_import_review_draft_event;
DROP TABLE IF EXISTS catalog_import_review_draft;
DELETE FROM schema_migration WHERE version='000006_catalog_import_review_draft';
COMMIT;
