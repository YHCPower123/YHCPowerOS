BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_current_absence WHERE reason='STOPPED') THEN
    RAISE EXCEPTION USING MESSAGE='GEO_MONTHLY_STOP_ROLLBACK_REQUIRES_NO_STOPPED_BOUNDARIES';
  END IF;
END $$;
DROP FUNCTION public.catalog_stop_geo_monthly(uuid,text,text,uuid);
DROP FUNCTION public.catalog_geo_monthly_stop_preview(uuid,text);
ALTER TABLE public.catalog_current_absence DROP COLUMN reason;
DELETE FROM public.schema_migration WHERE version='000037_catalog_geo_monthly_stop';
COMMIT;
