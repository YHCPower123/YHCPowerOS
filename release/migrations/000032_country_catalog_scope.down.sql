BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_price_area_country WHERE country_code <> 'CN')
     OR EXISTS (
       SELECT 1 FROM public.admin_region ar
       JOIN public.catalog_release cr USING(release_id)
       WHERE cr.status IN ('PUBLISHED','INACTIVE')
         AND public.catalog_country_code_for_region_release(ar.release_id) <> 'CN'
     ) THEN
    RAISE EXCEPTION USING MESSAGE = 'COUNTRY_SCOPE_ROLLBACK_REQUIRES_EMPTY_FOREIGN_DATA';
  END IF;
END;
$$;

DROP TRIGGER catalog_country_scope_publish_trigger ON public.catalog_release;
DROP FUNCTION public.catalog_country_scope_publish_guard();
DROP FUNCTION public.catalog_country_code_for_region(uuid);
DROP FUNCTION public.catalog_country_code_for_region_release(uuid);
DROP TABLE public.catalog_price_area_country;
DELETE FROM public.schema_migration WHERE version = '000032_country_catalog_scope';
COMMIT;
