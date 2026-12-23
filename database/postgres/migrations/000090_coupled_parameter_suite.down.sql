BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.coupled_parameter_suite) OR EXISTS(SELECT 1 FROM public.simulation_preset_key WHERE removed_at IS NOT NULL) THEN
  RAISE EXCEPTION 'COUPLED_SUITE_HISTORY_REQUIRES_FORWARD_MIGRATION';
 END IF;
END $$;
DROP FUNCTION public.coupled_parameter_suite_remove(text,text,bigint,uuid,uuid);
DROP FUNCTION public.coupled_parameter_suite_profile_write(text,text,text,bigint,jsonb,uuid);
DROP FUNCTION public.coupled_parameter_suite_put(uuid,jsonb,uuid);
DROP FUNCTION public.coupled_parameter_suite_payload(uuid);
DROP TABLE public.coupled_parameter_suite;
DROP FUNCTION public.coupled_parameter_suite_guard();
DROP FUNCTION public.simulation_preset_write(text,text,text,text,bigint,jsonb,uuid);
ALTER FUNCTION public.simulation_preset_write_v089(text,text,text,text,bigint,jsonb,uuid) RENAME TO simulation_preset_write;
GRANT EXECUTE ON FUNCTION public.simulation_preset_write(text,text,text,text,bigint,jsonb,uuid) TO yhcpower_runtime;
CREATE OR REPLACE FUNCTION public.simulation_preset_state(c text,category text,key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('countryCode',country_code,'category',category_code,'presetKey',preset_key,
  'objectId',object_id,'revision',revision,'status',CASE WHEN stopped THEN 'STOPPED' WHEN current_release_id IS NOT NULL THEN 'PUBLISHED' ELSE 'DRAFT' END,
  'draft',public.simulation_preset_record(draft_release_id),'current',public.simulation_preset_record(current_release_id))
 FROM public.simulation_preset_key WHERE country_code=c AND category_code=category AND preset_key=key
$$;
ALTER TABLE public.simulation_preset_key DROP COLUMN removed_at;
DELETE FROM public.schema_migration WHERE version='000090_coupled_parameter_suite';
COMMIT;
