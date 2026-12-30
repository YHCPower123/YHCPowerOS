BEGIN;
-- Private personal data, not another platform publication catalog.
CREATE TABLE public.load_personal_configuration (
 configuration_id uuid PRIMARY KEY,
 owner_user_id uuid NOT NULL,
 country_code text NOT NULL CHECK(country_code ~ '^[A-Z]{2}$'),
 display_name text NOT NULL CHECK(length(display_name) BETWEEN 1 AND 120 AND display_name=btrim(display_name)),
 revision bigint NOT NULL CHECK(revision>0),
 draft_json jsonb NOT NULL CHECK(public.load_policy_valid_draft(draft_json))
);
ALTER TABLE public.load_personal_configuration OWNER TO yhcpower_app;
CREATE INDEX load_personal_owner_country ON public.load_personal_configuration(owner_user_id,country_code);
REVOKE ALL ON public.load_personal_configuration FROM PUBLIC,yhcpower_runtime;

CREATE FUNCTION public.load_personal_read(p_owner uuid,p_country text,p_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE rows jsonb; total integer;
BEGIN
 IF p_owner IS NULL OR p_country IS NULL OR p_country !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'LOAD_PERSONAL_INPUT_INVALID'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('owner',owner_user_id,'country',country_code,'id',configuration_id,
  'name',display_name,'revision',revision,'draft',draft_json) ORDER BY display_name,configuration_id),'[]'::jsonb) INTO rows
 FROM public.load_personal_configuration WHERE owner_user_id=p_owner AND country_code=p_country AND (p_id IS NULL OR configuration_id=p_id);
 IF p_id IS NOT NULL AND jsonb_array_length(rows)=0 THEN RAISE EXCEPTION 'LOAD_PERSONAL_NOT_FOUND'; END IF;
 SELECT count(*) INTO total FROM public.load_personal_configuration WHERE owner_user_id=p_owner;
 RETURN jsonb_build_object('rows',rows,'total',total);
END $$;
ALTER FUNCTION public.load_personal_read(uuid,text,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.load_personal_read(uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.load_personal_read(uuid,text,uuid) TO yhcpower_runtime;

CREATE FUNCTION public.load_personal_write(p_action text,p_owner uuid,p_country text,p_id uuid,p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.load_personal_configuration%ROWTYPE; stripped jsonb; expected bigint;
BEGIN
 IF p_owner IS NULL OR p_country IS NULL OR p_country !~ '^[A-Z]{2}$' OR p_action IS NULL OR p_action NOT IN ('create','update','delete')
  OR jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'LOAD_PERSONAL_INPUT_INVALID'; END IF;
 -- The same owner lock serializes all device/country creates and deletes.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_owner::text,8353001));
 IF p_action='create' THEN
  IF p_id IS NOT NULL OR (SELECT count(*) FROM public.load_personal_configuration WHERE owner_user_id=p_owner)>=30 THEN RAISE EXCEPTION 'LOAD_PERSONAL_LIMIT_REACHED'; END IF;
  p_id=gen_random_uuid();
 ELSE
  SELECT * INTO row FROM public.load_personal_configuration WHERE owner_user_id=p_owner AND country_code=p_country AND configuration_id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LOAD_PERSONAL_NOT_FOUND'; END IF;
  IF jsonb_typeof(p_body->'expectedRevision') IS DISTINCT FROM 'number' OR p_body->>'expectedRevision' !~ '^[1-9][0-9]*$' THEN RAISE EXCEPTION 'LOAD_PERSONAL_INPUT_INVALID'; END IF;
  expected=(p_body->>'expectedRevision')::bigint;
  IF row.revision<>expected THEN RAISE EXCEPTION 'LOAD_PERSONAL_REVISION_CONFLICT'; END IF;
 END IF;
 IF p_action='delete' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p_body))<>1 THEN RAISE EXCEPTION 'LOAD_PERSONAL_INPUT_INVALID'; END IF;
  DELETE FROM public.load_personal_configuration WHERE configuration_id=p_id AND owner_user_id=p_owner AND country_code=p_country;
  RETURN NULL;
 END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_body))<>(CASE WHEN p_action='create' THEN 4 ELSE 5 END)
  OR jsonb_typeof(p_body->'name') IS DISTINCT FROM 'string' OR jsonb_typeof(p_body->'systemDefault') IS DISTINCT FROM 'boolean' OR p_body->>'systemDefault' IS DISTINCT FROM 'false'
  OR length(p_body->>'name') NOT BETWEEN 1 AND 120 OR p_body->>'name'<>btrim(p_body->>'name') THEN RAISE EXCEPTION 'LOAD_PERSONAL_INPUT_INVALID'; END IF;
 stripped=p_body-'name'-'systemDefault'-'expectedRevision';
 IF NOT public.load_policy_valid_draft(stripped) OR stripped->'defaultParameters'->'productionCalendar'->>'countryCode' IS NOT NULL
  AND stripped->'defaultParameters'->'productionCalendar'->>'countryCode'<>p_country THEN RAISE EXCEPTION 'LOAD_PERSONAL_INPUT_INVALID'; END IF;
 INSERT INTO public.load_personal_configuration(configuration_id,owner_user_id,country_code,display_name,revision,draft_json)
 VALUES(p_id,p_owner,p_country,p_body->>'name',CASE WHEN p_action='create' THEN 1 ELSE row.revision+1 END,stripped)
 ON CONFLICT(configuration_id) DO UPDATE SET display_name=excluded.display_name,revision=excluded.revision,draft_json=excluded.draft_json;
 RETURN public.load_personal_read(p_owner,p_country,p_id)->'rows'->0;
END $$;
ALTER FUNCTION public.load_personal_write(text,uuid,text,uuid,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.load_personal_write(text,uuid,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.load_personal_write(text,uuid,text,uuid,jsonb) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000053_load_personal_configurations');
COMMIT;
