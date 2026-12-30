BEGIN;
DROP TABLE public.site_brand;
DELETE FROM public.schema_migration WHERE version='000171_site_brand';
COMMIT;
