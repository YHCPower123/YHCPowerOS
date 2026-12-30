BEGIN;
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM public.catalog_release release
    JOIN public.catalog_object object ON object.object_id = release.object_id
    JOIN public.admin_region region ON region.release_id = release.release_id
    WHERE object.category_code = 'ADMIN_REGION'
      AND region.region_level = 'COUNTRY'
      AND release.schema_version = '2.0.0'
  ) THEN
    RAISE EXCEPTION USING MESSAGE = 'COUNTRY_TIME_ZONE_ADMIN_ROLLBACK_REQUIRES_NO_V2_RECORDS';
  END IF;
END $$;
DROP TRIGGER catalog_country_time_zone_publish_trigger ON public.catalog_release;
DROP FUNCTION public.catalog_country_time_zone_publish_guard();
ALTER TABLE public.admin_region DROP CONSTRAINT admin_region_time_zone_country_ck;
ALTER TABLE public.admin_region DROP COLUMN time_zone;
DELETE FROM public.schema_migration WHERE version = '000034_country_time_zone_admin';
COMMIT;
