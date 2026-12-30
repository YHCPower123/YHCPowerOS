BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.simulation_preset_key) OR EXISTS(SELECT 1 FROM public.simulation_preset_value)
  OR EXISTS(SELECT 1 FROM public.catalog_object WHERE category_code IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS'))
 THEN RAISE EXCEPTION 'SIMULATION_PRESET_DOWN_REFUSES_DATA'; END IF;
END $$;
DROP TRIGGER simulation_preset_value_guard ON public.simulation_preset_value;
DROP TRIGGER simulation_preset_source_owner ON public.catalog_release_source;
DROP TRIGGER simulation_preset_release_owner ON public.catalog_release;
DROP TRIGGER simulation_preset_object_owner ON public.catalog_object;
DROP FUNCTION public.simulation_preset_write(text,text,text,text,bigint,jsonb,uuid);
DROP FUNCTION public.simulation_preset_history(text,text,uuid);
DROP FUNCTION public.simulation_preset_states(text,text);
DROP FUNCTION public.simulation_preset_state(text,text,text);
DROP FUNCTION public.simulation_preset_record(uuid);
DROP FUNCTION public.simulation_preset_value_guard();
DROP FUNCTION public.simulation_preset_owned_guard();
DROP FUNCTION public.simulation_preset_valid(jsonb,boolean);
DROP FUNCTION public.simulation_preset_canonical(jsonb);
DROP TABLE public.simulation_preset_value;
DROP TABLE public.simulation_preset_key;
DELETE FROM public.schema_migration WHERE version='000074_simulation_presets';
COMMIT;
