BEGIN;
DROP TRIGGER IF EXISTS catalog_formal_data_revision_tou_stop ON public.catalog_tou_monthly_stop;
DROP TRIGGER IF EXISTS catalog_formal_data_revision_absence ON public.catalog_current_absence;
DROP TRIGGER IF EXISTS catalog_formal_data_revision_tou_source ON public.tou_price_area_source;
DROP TRIGGER IF EXISTS catalog_formal_data_revision_release ON public.catalog_release;
DROP FUNCTION IF EXISTS public.bump_catalog_formal_data_revision();
DROP TABLE IF EXISTS public.catalog_formal_data_revision;
DELETE FROM public.schema_migration WHERE version = '000030_catalog_data_revision';
COMMIT;
