BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT FROM public.province_carbon_reference) OR EXISTS(SELECT FROM public.catalog_object WHERE category_code='PROVINCE_CARBON_REFERENCE') THEN
  RAISE EXCEPTION 'CARBON_ROLLBACK_HAS_RECORDS';
 END IF;
END $$;
DROP TRIGGER province_carbon_publish_guard ON public.catalog_release;
DROP FUNCTION public.province_carbon_publish_guard();
DROP TRIGGER province_carbon_payload_guard ON public.province_carbon_reference;
DROP FUNCTION public.province_carbon_payload_guard();
DROP TABLE public.province_carbon_reference;
DELETE FROM public.schema_migration WHERE version='000082_province_carbon_reference';
COMMIT;
