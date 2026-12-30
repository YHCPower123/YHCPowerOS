BEGIN;
ALTER TABLE public.simulation_preview_defaults DROP CONSTRAINT simulation_preview_defaults_model_code_check;
ALTER TABLE public.simulation_preview_defaults ADD CONSTRAINT simulation_preview_defaults_model_code_check CHECK(model_code IN ('PV','STORAGE','WIND','CHARGING','DIESEL'));
-- No unapproved numeric defaults.
INSERT INTO public.schema_migration(version) VALUES('000080_diesel_preview_defaults');
COMMIT;
