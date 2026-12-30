BEGIN;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.product_user_account) OR EXISTS(SELECT 1 FROM public.product_private_state) THEN RAISE EXCEPTION 'ACCOUNT_ROLLBACK_HAS_DATA'; END IF;
END $$;
DROP FUNCTION public.product_private_action(text,uuid,uuid,jsonb);
DROP FUNCTION public.product_account_action(text,jsonb);
DROP TABLE public.product_private_state,public.product_private_clock,public.product_user_session,public.product_user_account;
DELETE FROM public.schema_migration WHERE version='000059_product_accounts';
COMMIT;
