BEGIN;
DROP TABLE public.project_stage;
ALTER TABLE public.platform_project DROP CONSTRAINT platform_project_spot, DROP COLUMN region_code, DROP COLUMN longitude, DROP COLUMN latitude, DROP COLUMN placed_by, DROP COLUMN placed_at;
DELETE FROM public.schema_migration WHERE version='000191_project_stages';
COMMIT;
