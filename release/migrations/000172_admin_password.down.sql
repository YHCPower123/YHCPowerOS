BEGIN;
DROP TABLE public.admin_password_session;
DROP TABLE public.admin_password;
DELETE FROM public.schema_migration WHERE version='000172_admin_password';
COMMIT;
