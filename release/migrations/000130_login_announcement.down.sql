BEGIN;
DROP TABLE public.login_announcement;
DELETE FROM public.schema_migration WHERE version = '000130_login_announcement';
COMMIT;
