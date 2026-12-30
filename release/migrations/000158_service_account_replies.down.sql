BEGIN;
DROP TABLE public.service_account_replies;
DELETE FROM public.schema_migration WHERE version = '000158_service_account_replies';
COMMIT;
