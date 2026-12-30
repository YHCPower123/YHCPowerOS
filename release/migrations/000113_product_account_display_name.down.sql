BEGIN;
-- Names are account data and survive rollback of the editing feature.
DROP FUNCTION public.product_account_rename(text, text);
DROP TRIGGER product_account_wechat_default_name ON public.product_user_account;
DROP FUNCTION public.product_account_wechat_default_name();
DELETE FROM public.schema_migration WHERE version = '000113_product_account_display_name';
COMMIT;
