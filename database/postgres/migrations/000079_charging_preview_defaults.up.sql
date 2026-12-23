BEGIN;
ALTER TABLE public.simulation_preview_defaults
 DROP CONSTRAINT simulation_preview_defaults_model_code_check;
ALTER TABLE public.simulation_preview_defaults
 ADD CONSTRAINT simulation_preview_defaults_model_code_check
 CHECK(model_code IN ('PV','STORAGE','WIND','CHARGING'));
-- Deliberately no business values: missing defaults remain missing.
INSERT INTO public.schema_migration(version) VALUES('000079_charging_preview_defaults');
COMMIT;
