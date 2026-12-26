BEGIN;
DO $$
DECLARE definition text; signature text;
 old_categories text:='(''CABLE_LOSS_PROFILE'',''PV_FORMAL_DEFAULTS'')';
 new_categories text:='(''CABLE_LOSS_PROFILE'',''PV_FORMAL_DEFAULTS'',''COUPLED_SIMULATION_PROFILE'')';
 branch text:=E'\n IF v->>''category''=''COUPLED_SIMULATION_PROFILE'' THEN RETURN public.simulation_preset_coupled_valid(v,complete); END IF;';
BEGIN
 IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000089_coupled_simulation_profile' THEN
  RAISE EXCEPTION 'COUPLED_PROFILE_DOWN_REQUIRES089';
 END IF;
 IF EXISTS(SELECT 1 FROM public.catalog_object WHERE category_code='COUPLED_SIMULATION_PROFILE')
  OR EXISTS(SELECT 1 FROM public.simulation_preset_key WHERE category_code='COUPLED_SIMULATION_PROFILE') THEN
  RAISE EXCEPTION 'COUPLED_PROFILE_DOWN_WOULD_LOSE_DATA';
 END IF;
 definition:=pg_get_functiondef('public.simulation_preset_valid(jsonb,boolean)'::regprocedure);
 IF position(branch IN definition)=0 THEN RAISE EXCEPTION 'COUPLED_PROFILE_DOWN_VALIDATOR_INVALID'; END IF;
 EXECUTE replace(definition,branch,'');
 FOREACH signature IN ARRAY ARRAY['public.simulation_preset_write(text,text,text,text,bigint,jsonb,uuid)','public.simulation_preset_owned_guard()'] LOOP
  definition:=pg_get_functiondef(signature::regprocedure);
  IF position(new_categories IN definition)=0 THEN RAISE EXCEPTION 'COUPLED_PROFILE_DOWN_CATEGORY_INVALID'; END IF;
  EXECUTE replace(definition,new_categories,old_categories);
 END LOOP;
END $$;
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT simulation_preset_key_category_code_check;
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT simulation_preset_key_category_code_check
 CHECK(category_code IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS'));
DROP FUNCTION public.simulation_preset_coupled_valid(jsonb,boolean);
DELETE FROM public.schema_migration WHERE version='000089_coupled_simulation_profile';
COMMIT;
