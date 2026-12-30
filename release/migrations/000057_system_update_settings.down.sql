BEGIN;
DROP TABLE public.system_update_settings;
DELETE FROM public.schema_migration WHERE version='000057_system_update_settings';
COMMIT;
