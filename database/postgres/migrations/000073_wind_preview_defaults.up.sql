BEGIN;
-- Extend the existing owner table; keep every PV/STORAGE value and revision.
ALTER TABLE public.simulation_preview_defaults
    DROP CONSTRAINT simulation_preview_defaults_model_code_check;
ALTER TABLE public.simulation_preview_defaults
    ADD CONSTRAINT simulation_preview_defaults_model_code_check
    CHECK(model_code IN ('PV','STORAGE','WIND'));
-- No location, energy, load, product fact or result defaults are seeded.
INSERT INTO public.schema_migration(version) VALUES('000073_wind_preview_defaults');
COMMIT;
