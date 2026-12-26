BEGIN;
DROP TABLE public.service_account_welcome;
DROP TABLE public.product_download_settings;
DELETE FROM public.schema_migration WHERE version = '000155_site_pages';
COMMIT;
