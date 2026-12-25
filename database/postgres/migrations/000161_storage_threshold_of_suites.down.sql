BEGIN;
-- The initial value is not restored: it did not match the published suites.
DELETE FROM public.schema_migration WHERE version='000161_storage_threshold_of_suites';
COMMIT;
