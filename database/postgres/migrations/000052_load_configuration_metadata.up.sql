BEGIN;
-- Optional module-local configuration metadata. Never rewrites saved publications.
ALTER FUNCTION public.load_policy_valid_draft(jsonb) RENAME TO load_policy_valid_calendar_v1;
CREATE FUNCTION public.load_policy_valid_draft(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE clean jsonb:=value; info jsonb;
BEGIN
 IF value->'defaultParameters' ? 'configurationInfo' THEN
  info:=value->'defaultParameters'->'configurationInfo';
  IF jsonb_typeof(info) IS DISTINCT FROM 'object'
   OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(info) key) IS DISTINCT FROM ARRAY['description','shiftCategory']
   OR jsonb_typeof(info->'description') IS DISTINCT FROM 'string' OR length(info->>'description')>1000
   OR jsonb_typeof(info->'shiftCategory') IS DISTINCT FROM 'string'
   OR info->>'shiftCategory' NOT IN ('正常白班','白班+晚班','三班两倒','其他排班') THEN RETURN false; END IF;
  clean:=clean#-'{defaultParameters,configurationInfo}';
 END IF;
 RETURN public.load_policy_valid_calendar_v1(clean);
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
ALTER FUNCTION public.load_policy_valid_draft(jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.load_policy_valid_draft(jsonb),public.load_policy_valid_calendar_v1(jsonb) FROM PUBLIC,yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000052_load_configuration_metadata');
COMMIT;
