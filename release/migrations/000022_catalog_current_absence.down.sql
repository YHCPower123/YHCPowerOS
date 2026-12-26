BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_current_absence) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_CURRENT_ABSENCE_ROLLBACK_REQUIRES_EMPTY_TABLE';
  END IF;
END $$;
DROP TABLE public.catalog_current_absence;
DELETE FROM public.schema_migration WHERE version='000022_catalog_current_absence';
COMMIT;
