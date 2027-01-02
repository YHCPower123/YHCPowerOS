BEGIN;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.simulation_preset_key WHERE category_code='ASSISTANT_FLOW_PACK') THEN RAISE EXCEPTION 'ASSISTANT_FLOW_DATA_EXISTS'; END IF; END $$;
DROP FUNCTION public.assistant_flow_write(text,text,bigint,jsonb,uuid,text,uuid);
DROP FUNCTION public.simulation_preset_valid(jsonb,boolean);
ALTER FUNCTION public.simulation_preset_valid_v198(jsonb,boolean) RENAME TO simulation_preset_valid;
DROP FUNCTION public.assistant_flow_valid(jsonb,boolean);
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT assistant_flow_single_key;
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT simulation_preset_key_category_code_check;
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT simulation_preset_key_category_code_check CHECK(category_code IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN','FINANCIAL_CALCULATION_PLUGIN','OPTIMIZATION_ANALYSIS_PLUGIN'));
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT coupled_only_removal;
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT coupled_only_removal CHECK(removed_at IS NULL OR category_code IN ('COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN','FINANCIAL_CALCULATION_PLUGIN','OPTIMIZATION_ANALYSIS_PLUGIN'));
CREATE OR REPLACE FUNCTION public.simulation_preset_owned_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE id uuid; category text;
BEGIN
 IF TG_TABLE_NAME='catalog_object' THEN category:=COALESCE(NEW.category_code,OLD.category_code);
 ELSIF TG_TABLE_NAME='catalog_release' THEN
  SELECT category_code INTO category FROM public.catalog_object WHERE object_id=COALESCE(NEW.object_id,OLD.object_id);
 ELSE
  SELECT o.category_code INTO category FROM public.catalog_release r JOIN public.catalog_object o USING(object_id)
   WHERE r.release_id=COALESCE(NEW.release_id,OLD.release_id);
 END IF;
 IF category IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN','FINANCIAL_CALCULATION_PLUGIN','OPTIMIZATION_ANALYSIS_PLUGIN') AND current_user<>'yhcpower_app' THEN
  RAISE EXCEPTION 'SIMULATION_PRESET_OWNER_REQUIRED';
 END IF;
 RETURN COALESCE(NEW,OLD);
END $$;
DELETE FROM public.schema_migration WHERE version='000199_assistant_flows';
COMMIT;
