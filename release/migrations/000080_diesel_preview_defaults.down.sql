BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.simulation_preview_defaults WHERE model_code='DIESEL') THEN
  RAISE EXCEPTION 'DIESEL_DEFAULTS_SAVED_DATA_REFUSES_DOWNGRADE';
 END IF;
END $$;
ALTER TABLE public.simulation_preview_defaults DROP CONSTRAINT simulation_preview_defaults_model_code_check;
ALTER TABLE public.simulation_preview_defaults ADD CONSTRAINT simulation_preview_defaults_model_code_check CHECK(model_code IN ('PV','STORAGE','WIND','CHARGING'));
DELETE FROM public.schema_migration WHERE version='000080_diesel_preview_defaults';
COMMIT;
