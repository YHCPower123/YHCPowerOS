BEGIN;

-- Preserve the exact 075 closed validator, including all old-version semantics.
-- New admission strips ONLY the newly admitted field for legacy validation;
-- this is a validation projection, never a stored value or a data backfill.
DO $$
DECLARE definition text;
BEGIN
 IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000075_pv_lifetime_defaults' THEN
  RAISE EXCEPTION 'PV_OPERATING_YEARS_REQUIRES075';
 END IF;
 IF to_regprocedure('public.simulation_preset_valid_v11(jsonb,boolean)') IS NOT NULL THEN
  RAISE EXCEPTION 'PV_OPERATING_YEARS_MIGRATION_ALREADY_ADMITTED';
 END IF;
 definition:=pg_get_functiondef('public.simulation_preset_valid(jsonb,boolean)'::regprocedure);
 definition:=replace(definition,'FUNCTION public.simulation_preset_valid(', 'FUNCTION public.simulation_preset_valid_v11(');
 IF position('FUNCTION public.simulation_preset_valid_v11(' IN definition)=0 THEN
  RAISE EXCEPTION 'PV_OPERATING_YEARS_PREDECESSOR_INVALID';
 END IF;
 EXECUTE definition;
END $$;
REVOKE ALL ON FUNCTION public.simulation_preset_valid_v11(jsonb,boolean) FROM PUBLIC,yhcpower_runtime;

CREATE OR REPLACE FUNCTION public.simulation_preset_valid(v jsonb, complete boolean) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE n jsonb; legacy jsonb;
BEGIN
 IF v->>'contractVersion' IS DISTINCT FROM '1.2.0' THEN
  RETURN public.simulation_preset_valid_v11(v,complete);
 END IF;
 IF v->>'category' IS DISTINCT FROM 'PV_FORMAL_DEFAULTS'
  OR jsonb_typeof(v->'parameters') IS DISTINCT FROM 'object'
  OR NOT (v->'parameters') ? 'operatingYears' THEN RETURN false; END IF;
 n:=v->'parameters'->'operatingYears';
 IF n='null'::jsonb THEN
  IF complete THEN RETURN false; END IF;
 ELSIF jsonb_typeof(n) IS DISTINCT FROM 'number' OR n::text !~ '^[1-9][0-9]*$'
  OR n::text::numeric>9007199254740991 THEN RETURN false;
 END IF;
 legacy:=jsonb_set(v #- '{parameters,operatingYears}','{contractVersion}','"1.1.0"'::jsonb);
 RETURN public.simulation_preset_valid_v11(legacy,complete);
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;

ALTER TABLE public.simulation_preset_value DROP CONSTRAINT simulation_preset_value_contract_version_check;
ALTER TABLE public.simulation_preset_value ADD CONSTRAINT simulation_preset_value_contract_version_check
 CHECK(contract_version IN ('1.0.0','1.1.0','1.2.0'));

INSERT INTO public.schema_migration(version) VALUES('000076_pv_operating_years');
COMMIT;
