BEGIN;
DELETE FROM public.energy_map_figure WHERE figure IN ('NUCLEAR_KW','NUCLEAR_PLANNED_KW');
ALTER TABLE public.energy_map_figure DROP CONSTRAINT energy_map_figure_figure_check;
ALTER TABLE public.energy_map_figure ADD CONSTRAINT energy_map_figure_figure_check CHECK(figure IN ('PV_CI_KW','PV_HOME_COUNT','PV_HOME_KW','WIND_DISTRIBUTED_KW','STORAGE_HOME_KWH','POPULATION',
 'POWER_USE_KWH','HOME_USE_KWH','CHARGER_COUNT'));
DELETE FROM public.schema_migration WHERE version='000184_energy_map_nuclear';
COMMIT;
