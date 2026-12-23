BEGIN;
DROP FUNCTION public.admin_business_summary();
DELETE FROM public.schema_migration WHERE version='000145_admin_business_summary';
COMMIT;
