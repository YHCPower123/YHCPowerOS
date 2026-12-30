BEGIN;
-- Validation-only extension. Existing publications and project captures are not rewritten.
ALTER FUNCTION public.load_policy_valid_draft(jsonb) RENAME TO load_policy_valid_settings_v1;
CREATE FUNCTION public.load_policy_valid_draft(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE clean jsonb:=value; choices jsonb; source jsonb; row jsonb; rows jsonb:='[]'::jsonb; item record;
BEGIN
 source:=value->'defaultParameters'->'productionCalendar';
 IF value->'defaultParameters'->'productionSettings' ? 'holidaySelections' THEN
  choices:=value->'defaultParameters'->'productionSettings'->'holidaySelections';
  IF jsonb_typeof(choices) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  FOR item IN SELECT key,val FROM jsonb_each(choices) AS entries(key,val) LOOP
   IF item.key !~ '^[A-Z]{2}-[0-9]{1,4}-.+$' OR jsonb_typeof(item.val) IS DISTINCT FROM 'boolean'
    OR source IS NOT NULL AND left(item.key,3) IS DISTINCT FROM source->>'countryCode'||'-' THEN RETURN false; END IF;
  END LOOP;
  clean:=clean#-'{defaultParameters,productionSettings,holidaySelections}';
 END IF;
 IF jsonb_typeof(source)='object' AND jsonb_typeof(source->'years')='array' THEN
  FOR row IN SELECT jsonb_array_elements(source->'years') LOOP
   IF row->>'sourceKind'='SIMULATED' THEN
    IF source->>'countryCode' IS DISTINCT FROM 'CN' OR source->>'calendarVersion' NOT IN ('SIMULATED_CN_FIXED_V1','USER_PRODUCTION_CALENDAR_V1')
     OR row->>'documentNumber' IS DISTINCT FROM '' OR row->'publishedDate' IS DISTINCT FROM 'null'::jsonb
     OR row->'sourceUrl' IS DISTINCT FROM 'null'::jsonb OR row->'evidenceUrl' IS DISTINCT FROM 'null'::jsonb THEN RETURN false; END IF;
    -- Only the private validation copy uses the earlier source validator's manual variant.
    row:=jsonb_set(row,'{sourceKind}','"MANUAL"'::jsonb);
   END IF;
   rows:=rows||jsonb_build_array(row);
  END LOOP;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(source->'years') y WHERE y->>'sourceKind'='SIMULATED') THEN
   source:=jsonb_set(jsonb_set(source,'{years}',rows),'{calendarVersion}','"USER_PRODUCTION_CALENDAR_V1"'::jsonb);
   clean:=jsonb_set(clean,'{defaultParameters,productionCalendar}',source);
  END IF;
 END IF;
 RETURN public.load_policy_valid_settings_v1(clean);
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
ALTER FUNCTION public.load_policy_valid_draft(jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.load_policy_valid_draft(jsonb),public.load_policy_valid_settings_v1(jsonb) FROM PUBLIC,yhcpower_runtime;
-- Keep the existing write function/OID and all its concurrency/permission behavior.
DO $$
DECLARE definition text; marker text;
BEGIN
 definition:=pg_get_functiondef('public.load_policy_write(text,text,jsonb,uuid)'::regprocedure);
 marker:='IF NOT public.load_policy_valid_draft(value-''name''-''systemDefault'')';
 IF position(marker IN definition)=0 THEN RAISE EXCEPTION 'LOAD_POLICY_WRITE_BASELINE_CHANGED'; END IF;
 definition:=replace(definition,marker,marker||'
      OR EXISTS(SELECT 1 FROM jsonb_object_keys(COALESCE(value->''defaultParameters''->''productionSettings''->''holidaySelections'',''{}''::jsonb)) choice WHERE left(choice,3) IS DISTINCT FROM country||''-'')');
 marker:='IF NOT public.load_policy_valid_draft(r.draft_payload-''name''-''systemDefault'')';
 IF position(marker IN definition)=0 THEN RAISE EXCEPTION 'LOAD_POLICY_WRITE_BASELINE_CHANGED'; END IF;
 definition:=replace(definition,marker,marker||'
          OR EXISTS(SELECT 1 FROM jsonb_object_keys(COALESCE(r.draft_payload->''defaultParameters''->''productionSettings''->''holidaySelections'',''{}''::jsonb)) choice WHERE left(choice,3) IS DISTINCT FROM country||''-'')');
 EXECUTE definition;
END $$;
INSERT INTO public.schema_migration(version) VALUES('000051_load_policy_holiday_selections');
COMMIT;
