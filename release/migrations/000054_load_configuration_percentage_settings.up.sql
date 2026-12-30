BEGIN;
-- Validation-only optional extension. No catalog, private row or project backfill.
CREATE OR REPLACE FUNCTION public.load_policy_valid_draft(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE clean jsonb:=value; info jsonb; profile jsonb; amplitude jsonb; shifts jsonb;
 row jsonb; rows jsonb:='[]'::jsonb; field text; scalar jsonb;
BEGIN
 IF value->'defaultParameters' ? 'configurationInfo' THEN
  info:=value->'defaultParameters'->'configurationInfo';
  IF jsonb_typeof(info) IS DISTINCT FROM 'object'
   OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(info) key) IS DISTINCT FROM ARRAY['description','shiftCategory']
   OR jsonb_typeof(info->'description') IS DISTINCT FROM 'string' OR length(info->>'description')>1000
   OR jsonb_typeof(info->'shiftCategory') IS DISTINCT FROM 'string'
   OR info->>'shiftCategory' NOT IN ('正常白班','白班+晚班','晚班+夜班','三班两倒','其他排班') THEN RETURN false; END IF;
  clean:=clean#-'{defaultParameters,configurationInfo}';
 END IF;
 profile:=value->'defaultParameters'->'monthlyProfile';
 IF profile ? 'newProjectRandomAmplitudePercent' THEN
  amplitude:=profile->'newProjectRandomAmplitudePercent';
  IF jsonb_typeof(amplitude) IS DISTINCT FROM 'array' OR jsonb_array_length(amplitude)<>12 THEN RETURN false; END IF;
  FOR scalar IN SELECT jsonb_array_elements(amplitude) LOOP
   IF jsonb_typeof(scalar) IS DISTINCT FROM 'string' OR length(scalar#>>'{}')>64
    OR scalar#>>'{}' !~ '^[0-9]+([.][0-9]{1,6})?$' THEN RETURN false; END IF;
  END LOOP;
  clean:=clean#-'{defaultParameters,monthlyProfile,newProjectRandomAmplitudePercent}';
 END IF;
 shifts:=value->'defaultParameters'->'productionSettings'->'shifts';
 IF jsonb_typeof(shifts)='array' THEN
  FOR row IN SELECT jsonb_array_elements(shifts) LOOP
   IF row ? 'baseLoadRatioPercent' OR row ? 'newProjectRandomAmplitudePercent' THEN
    IF NOT (row ? 'baseLoadRatioPercent' AND row ? 'newProjectRandomAmplitudePercent') THEN RETURN false; END IF;
    FOREACH field IN ARRAY ARRAY['baseLoadRatioPercent','newProjectRandomAmplitudePercent'] LOOP
     scalar:=row->field;
     IF jsonb_typeof(scalar) IS DISTINCT FROM 'string' OR length(scalar#>>'{}')>64
      OR scalar#>>'{}' !~ '^[0-9]+([.][0-9]{1,6})?$' THEN RETURN false; END IF;
    END LOOP;
    row:=row-'baseLoadRatioPercent'-'newProjectRandomAmplitudePercent';
   END IF;
   rows:=rows||jsonb_build_array(row);
  END LOOP;
  clean:=jsonb_set(clean,'{defaultParameters,productionSettings,shifts}',rows);
 END IF;
 -- Calendar/country, old range, required field and unknown-field checks stay authoritative.
 RETURN public.load_policy_valid_calendar_v1(clean);
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
ALTER FUNCTION public.load_policy_valid_draft(jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.load_policy_valid_draft(jsonb) FROM PUBLIC,yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000054_load_configuration_percentage_settings');
COMMIT;
