BEGIN;
DROP FUNCTION public.product_mini_admin(text, jsonb);
DROP TABLE public.product_mini_admin_scan;
DELETE FROM public.schema_migration WHERE version='000138_mini_admin_login';
COMMIT;
