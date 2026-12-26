BEGIN;
-- Only the new read function is removed. Never remove account/private data.
DROP FUNCTION public.product_account_admin_read(jsonb);
DELETE FROM public.schema_migration WHERE version='000065_product_account_list';
COMMIT;
