BEGIN;
-- Nuclear power is told as a total of a region only. There is still no place, and no single plant, in the data.
ALTER TABLE public.energy_map_figure DROP CONSTRAINT energy_map_figure_figure_check;
ALTER TABLE public.energy_map_figure ADD CONSTRAINT energy_map_figure_figure_check CHECK(figure IN ('PV_CI_KW','PV_HOME_COUNT','PV_HOME_KW','WIND_DISTRIBUTED_KW','STORAGE_HOME_KWH','POPULATION',
 'POWER_USE_KWH','HOME_USE_KWH','CHARGER_COUNT','NUCLEAR_KW','NUCLEAR_PLANNED_KW'));
INSERT INTO public.schema_migration(version) VALUES('000184_energy_map_nuclear');
COMMIT;
