BEGIN;
DROP FUNCTION public.admin_energy_workspaces(text,integer,integer);
DROP TABLE public.energy_workspace;
DELETE FROM public.schema_migration WHERE version='000146_energy_workspace';
COMMIT;
