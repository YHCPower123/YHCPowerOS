BEGIN;
DROP INDEX public.cloud_temporary_owner;
DELETE FROM public.schema_migration WHERE version='000162_temporary_project_owner';
COMMIT;
