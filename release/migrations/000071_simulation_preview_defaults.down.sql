BEGIN;
DO $$ BEGIN
    IF EXISTS(SELECT 1 FROM public.simulation_preview_defaults) THEN
        RAISE EXCEPTION 'SIMULATION_DEFAULTS_SAVED_DATA_REFUSES_DOWNGRADE';
    END IF;
END $$;
DROP TABLE public.simulation_preview_defaults;
DELETE FROM public.schema_migration WHERE version='000071_simulation_preview_defaults';
COMMIT;
