BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT FROM public.mechanism_price)
   OR EXISTS(SELECT FROM public.catalog_object WHERE category_code='MECHANISM_PRICE') THEN
   RAISE EXCEPTION 'MECHANISM_ROLLBACK_HAS_RECORDS';
 END IF;
END $$;
DROP TRIGGER mechanism_price_publish_guard ON public.catalog_release;
DROP FUNCTION public.mechanism_price_publish_guard();
DROP TRIGGER mechanism_price_payload_guard ON public.mechanism_price;
DROP FUNCTION public.mechanism_price_payload_guard();
DROP TABLE public.mechanism_price;
DELETE FROM public.schema_migration WHERE version='000081_mechanism_price';
COMMIT;
