BEGIN;
DROP TRIGGER product_mini_scan_registered ON public.product_mini_scan;
DROP FUNCTION public.product_mini_scan_registered();
DROP FUNCTION public.product_mini_start_from(text,jsonb);
DROP TABLE public.product_mini_scan_source;
DELETE FROM public.schema_migration WHERE version='000179_oem_registration';
COMMIT;
