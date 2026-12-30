BEGIN;
DO $$
DECLARE definition text;
BEGIN
 IF EXISTS(SELECT 1 FROM public.simulation_preset_value WHERE contract_version='1.2.0') THEN
  RAISE EXCEPTION 'PV_OPERATING_YEARS_DOWN_HAS_NEW_CONTRACT_DATA';
 END IF;
 definition:=pg_get_functiondef('public.simulation_preset_valid_v11(jsonb,boolean)'::regprocedure);
 definition:=replace(definition,'FUNCTION public.simulation_preset_valid_v11(', 'FUNCTION public.simulation_preset_valid(');
 EXECUTE definition;
END $$;
DROP FUNCTION public.simulation_preset_valid_v11(jsonb,boolean);
ALTER TABLE public.simulation_preset_value DROP CONSTRAINT simulation_preset_value_contract_version_check;
ALTER TABLE public.simulation_preset_value ADD CONSTRAINT simulation_preset_value_contract_version_check
 CHECK(contract_version IN ('1.0.0','1.1.0'));
DELETE FROM public.schema_migration WHERE version='000076_pv_operating_years';
COMMIT;
