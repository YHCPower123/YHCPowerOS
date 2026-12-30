BEGIN;
DROP FUNCTION public.energy_map_grant_names();
DROP TABLE public.energy_map_grant,public.energy_map_private;
DELETE FROM public.schema_migration WHERE version='000185_energy_map_private';
COMMIT;
