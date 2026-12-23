BEGIN;

DO $$ BEGIN
 IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000088_storage_revenue_reference' THEN
  RAISE EXCEPTION 'COUPLED_PROFILE_REQUIRES088';
 END IF;
 IF to_regprocedure('public.simulation_preset_coupled_valid(jsonb,boolean)') IS NOT NULL THEN
  RAISE EXCEPTION 'COUPLED_PROFILE_ALREADY_ADMITTED';
 END IF;
END $$;

-- A closed classified body, not another current-data store. No business seeds.
CREATE FUNCTION public.simulation_preset_coupled_valid(v jsonb, complete boolean) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p jsonb; k text; names text[]:=ARRAY['operatingYears','discountRate','sourceAllocation','financeMethodVersion',
 'cashTurnoverDays','receivableTurnoverDays','inventoryTurnoverDays','payableTurnoverDays','workingCapitalDaysPerYear'];
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'object'
  OR NOT v ?& ARRAY['category','countryCode','presetKey','name','projectTypes','contractVersion','methodVersion','sourceRefs','parameters']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(v) x WHERE x NOT IN ('category','countryCode','presetKey','name','projectTypes','contractVersion','methodVersion','sourceRefs','parameters'))
  OR v->>'category' IS DISTINCT FROM 'COUPLED_SIMULATION_PROFILE'
  OR v->>'contractVersion' IS DISTINCT FROM '1.0.0'
  OR v->>'methodVersion' IS DISTINCT FROM 'COUPLED_FORMAL_FIRST_YEAR_V1'
  OR jsonb_typeof(v->'countryCode') IS DISTINCT FROM 'string' OR coalesce(v->>'countryCode','') !~ '^[A-Z]{2}$'
  OR jsonb_typeof(v->'presetKey') IS DISTINCT FROM 'string' OR length(v->>'presetKey') NOT BETWEEN 1 AND 160 OR btrim(v->>'presetKey')=''
  OR jsonb_typeof(v->'name') IS DISTINCT FROM 'string' OR length(v->>'name') NOT BETWEEN 1 AND 1000 OR btrim(v->>'name')=''
  OR jsonb_typeof(v->'projectTypes') IS DISTINCT FROM 'array'
  OR jsonb_array_length(v->'projectTypes') NOT BETWEEN 1 AND 3
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(v->'projectTypes') x WHERE jsonb_typeof(x)<>'string' OR x#>>'{}' NOT IN ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE'))
  OR (SELECT count(*) FROM jsonb_array_elements(v->'projectTypes'))<>(SELECT count(DISTINCT x) FROM jsonb_array_elements(v->'projectTypes') x)
  OR jsonb_typeof(v->'sourceRefs') IS DISTINCT FROM 'array'
  OR jsonb_typeof(v->'parameters') IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v->'sourceRefs') s WHERE
   jsonb_typeof(s) IS DISTINCT FROM 'object' OR NOT s ?& ARRAY['sourceId','sourceTypeCode','locator','version','sha256']
   OR jsonb_typeof(s->'sourceId') IS DISTINCT FROM 'string'
   OR coalesce(s->>'sourceId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR jsonb_typeof(s->'sourceTypeCode') IS DISTINCT FROM 'string' OR coalesce(s->>'sourceTypeCode','') !~ '^[A-Z][A-Z0-9_]{1,63}$'
   OR jsonb_typeof(s->'locator') IS DISTINCT FROM 'string' OR btrim(coalesce(s->>'locator',''))=''
   OR (s->>'version' IS NOT NULL AND (jsonb_typeof(s->'version')<>'string' OR btrim(s->>'version')=''))
   OR (s->>'sha256' IS NOT NULL AND (jsonb_typeof(s->'sha256')<>'string' OR s->>'sha256' !~ '^[a-f0-9]{64}$'))
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(s) x WHERE x NOT IN ('sourceId','sourceTypeCode','locator','version','sha256'))
 ) THEN RETURN false; END IF;
 p:=v->'parameters';
 -- Internal SQL receives the API's normalized optional-null slots.
 IF NOT p ?& names OR EXISTS(SELECT 1 FROM jsonb_object_keys(p) x WHERE NOT x=ANY(names)) THEN RETURN false; END IF;
 IF p->>'operatingYears' IS NOT NULL AND (jsonb_typeof(p->'operatingYears')<>'number'
   OR p->>'operatingYears' !~ '^[1-9][0-9]*$' OR (p->>'operatingYears')::numeric>9007199254740991) THEN RETURN false; END IF;
 IF p->>'sourceAllocation' IS NOT NULL AND p->>'sourceAllocation' NOT IN ('WIND_FIRST','PV_FIRST','BALANCED') THEN RETURN false; END IF;
 IF p->>'financeMethodVersion' IS NOT NULL AND p->>'financeMethodVersion'<>'MODEL_FINANCIAL_STATEMENTS_V1' THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['discountRate','cashTurnoverDays','receivableTurnoverDays','inventoryTurnoverDays','payableTurnoverDays','workingCapitalDaysPerYear'] LOOP
  IF p->>k IS NOT NULL THEN
   IF jsonb_typeof(p->k)<>'string' OR p->>k !~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,12})?$'
    OR k='discountRate' AND (p->>k)::numeric>1
    OR k='workingCapitalDaysPerYear' AND (p->>k)::numeric<=0 THEN RETURN false; END IF;
  END IF;
 END LOOP;
 IF complete AND (jsonb_array_length(v->'sourceRefs')=0 OR EXISTS(SELECT 1 FROM
   unnest(ARRAY['operatingYears','discountRate','sourceAllocation','financeMethodVersion']) x WHERE p->>x IS NULL)) THEN RETURN false; END IF;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
ALTER FUNCTION public.simulation_preset_coupled_valid(jsonb,boolean) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.simulation_preset_coupled_valid(jsonb,boolean) FROM PUBLIC,yhcpower_runtime;

DO $$
DECLARE definition text; signature text;
 old_categories text:='(''CABLE_LOSS_PROFILE'',''PV_FORMAL_DEFAULTS'')';
 new_categories text:='(''CABLE_LOSS_PROFILE'',''PV_FORMAL_DEFAULTS'',''COUPLED_SIMULATION_PROFILE'')';
 branch text:=E'BEGIN\n IF v->>''category''=''COUPLED_SIMULATION_PROFILE'' THEN RETURN public.simulation_preset_coupled_valid(v,complete); END IF;';
BEGIN
 definition:=pg_get_functiondef('public.simulation_preset_valid(jsonb,boolean)'::regprocedure);
 IF definition !~ E'BEGIN\\r?\\n' THEN RAISE EXCEPTION 'COUPLED_PROFILE_VALIDATOR_PREDECESSOR_INVALID'; END IF;
 -- Insert the new branch only; leave every legacy version's validator untouched.
 definition:=overlay(definition placing branch from position('BEGIN' IN definition) for 5);
 EXECUTE definition;
 FOREACH signature IN ARRAY ARRAY['public.simulation_preset_write(text,text,text,text,bigint,jsonb,uuid)','public.simulation_preset_owned_guard()'] LOOP
  definition:=pg_get_functiondef(signature::regprocedure);
  IF position(old_categories IN definition)=0 THEN RAISE EXCEPTION 'COUPLED_PROFILE_CATEGORY_PREDECESSOR_INVALID'; END IF;
  EXECUTE replace(definition,old_categories,new_categories);
 END LOOP;
END $$;
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT simulation_preset_key_category_code_check;
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT simulation_preset_key_category_code_check
 CHECK(category_code IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE'));
INSERT INTO public.schema_migration(version) VALUES('000089_coupled_simulation_profile');
COMMIT;
