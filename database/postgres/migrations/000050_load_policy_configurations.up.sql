BEGIN;

-- Evolve the existing owned catalog, not an alternative source or history store.
ALTER TABLE public.load_policy_state DROP CONSTRAINT load_policy_state_pkey;
ALTER TABLE public.load_policy_state ADD PRIMARY KEY (country_code, policy_id);
ALTER TABLE public.load_policy_state ADD COLUMN configuration_name text NOT NULL DEFAULT '系统默认配置';
ALTER TABLE public.load_policy_state ADD COLUMN system_default boolean NOT NULL DEFAULT false;
ALTER TABLE public.load_policy_state ADD COLUMN named_configuration boolean NOT NULL DEFAULT false;
-- The pre-migration single current had an explicit meaning, unlike a list's first row.
UPDATE public.load_policy_state SET system_default=true;
CREATE UNIQUE INDEX load_policy_one_default ON public.load_policy_state(country_code) WHERE system_default;
ALTER TABLE public.load_policy_state ADD CHECK (length(btrim(configuration_name)) BETWEEN 1 AND 120);

-- Reuse the original source-calendar checks; extend only approved configuration fields.
ALTER FUNCTION public.load_policy_valid_draft(jsonb) RENAME TO load_policy_valid_source_v1;
CREATE FUNCTION public.load_policy_valid_draft(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE clean jsonb; p jsonb; settings jsonb; item jsonb; k text; ids text[]:=ARRAY[]::text[];
        occupied integer[]:=ARRAY[]::integer[]; hours integer[]; start_hour integer; end_hour integer;
BEGIN
  clean:=value; p:=value->'policy';
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(p) key WHERE key NOT IN ('loadAlgorithmVersion','initializationAlgorithm','distribution','ratioDecimalPlaces','afternoon','evening','night','monthly')) THEN RETURN false; END IF;
  FOREACH k IN ARRAY ARRAY['afternoon','evening','night','monthly'] LOOP
    IF k='monthly' AND NOT p ? k THEN CONTINUE; END IF;
    IF jsonb_typeof(p->k) IS DISTINCT FROM 'object'
      OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p->k) key) IS DISTINCT FROM ARRAY['high','low']
      OR jsonb_typeof(p->k->'low') IS DISTINCT FROM 'string' OR jsonb_typeof(p->k->'high') IS DISTINCT FROM 'string'
      OR p->k->>'low' !~ '^[0-9]+(\.[0-9]{1,6})?$' OR p->k->>'high' !~ '^[0-9]+(\.[0-9]{1,6})?$'
      THEN RETURN false; END IF;
    IF (p->k->>'low')::numeric>(p->k->>'high')::numeric OR (k='monthly' AND (p->k->>'low')::numeric<=0) THEN RETURN false; END IF;
  END LOOP;
  clean:=jsonb_set(clean,'{policy}',(p-'monthly')||'{"afternoon":{"low":"0.9","high":"1.1"},"evening":{"low":"0.7","high":"0.9"},"night":{"low":"0.6","high":"0.8"}}'::jsonb);
  IF value->'defaultParameters' ? 'productionSettings' THEN
    settings:=value->'defaultParameters'->'productionSettings';
    IF jsonb_typeof(settings) IS DISTINCT FROM 'object'
      OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(settings) key) IS DISTINCT FROM ARRAY['restLoadRatio','shiftType','shifts','statutoryHolidayEnabled','statutoryHolidayRatio','weekendRatio','weeklyRestType']
      OR jsonb_typeof(settings->'shiftType') IS DISTINCT FROM 'string'
      OR jsonb_typeof(settings->'statutoryHolidayEnabled') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(settings->'weeklyRestType') IS DISTINCT FROM 'string'
      OR settings->>'weeklyRestType' NOT IN ('无休','单休','双休')
      OR jsonb_typeof(settings->'shifts') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    FOREACH k IN ARRAY ARRAY['restLoadRatio','weekendRatio','statutoryHolidayRatio'] LOOP
      IF jsonb_typeof(settings->k) IS DISTINCT FROM 'string' OR settings->>k !~ '^[0-9]+(\.[0-9]{1,6})?$' THEN RETURN false; END IF;
      IF (settings->>k)::numeric>1 THEN RETURN false; END IF;
    END LOOP;
    IF jsonb_array_length(settings->'shifts')<>4 THEN RETURN false; END IF;
    FOR item IN SELECT jsonb_array_elements(settings->'shifts') LOOP
      IF jsonb_typeof(item) IS DISTINCT FROM 'object'
        OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(item) key) IS DISTINCT FROM ARRAY['enabled','endHour','id','startHour']
        OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string'
        OR item->>'id' NOT IN ('morning','afternoon','evening','night') OR item->>'id'=ANY(ids)
        OR jsonb_typeof(item->'enabled') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
      ids:=array_append(ids,item->>'id');
      FOREACH k IN ARRAY ARRAY['startHour','endHour'] LOOP
        IF jsonb_typeof(item->k) IS DISTINCT FROM 'number' OR item->>k !~ '^[0-9]{1,2}$' THEN RETURN false; END IF;
        IF (item->>k)::integer>24 THEN RETURN false; END IF;
      END LOOP;
      start_hour:=(item->>'startHour')::integer;end_hour:=(item->>'endHour')::integer;
      IF start_hour=end_hour OR (start_hour=24 AND end_hour=0) THEN RETURN false; END IF;
      IF (item->>'enabled')::boolean THEN
        SELECT COALESCE(array_agg(hour),'{}'::integer[]) INTO hours FROM generate_series(0,23) hour
          WHERE CASE WHEN start_hour<end_hour THEN hour>=start_hour AND hour<end_hour ELSE hour>=start_hour OR hour<end_hour END;
        IF occupied && hours THEN RETURN false; END IF;
        occupied:=occupied||hours;
      END IF;
    END LOOP;
    clean:=jsonb_set(clean,'{defaultParameters}',(clean->'defaultParameters')-'productionSettings');
  END IF;
  RETURN public.load_policy_valid_source_v1(clean);
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
ALTER FUNCTION public.load_policy_valid_draft(jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.load_policy_valid_draft(jsonb),public.load_policy_valid_source_v1(jsonb) FROM PUBLIC,yhcpower_runtime;

CREATE FUNCTION public.load_policy_current(country text, selected_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.load_policy_state%ROWTYPE;
BEGIN
  IF country IS NULL OR country !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'LOAD_POLICY_COUNTRY_INVALID'; END IF;
  SELECT * INTO r FROM public.load_policy_state
    WHERE country_code=country AND (CASE WHEN selected_id IS NULL THEN system_default ELSE policy_id=selected_id END);
  RETURN jsonb_build_object('contractVersion','1.0.0','countryCode',country,
    'scope',jsonb_build_object('scopeType','GLOBAL','ownerOemId',NULL),
    'status',CASE WHEN r.published_payload IS NULL THEN 'MISSING' ELSE 'PUBLISHED' END,
    'revision',COALESCE(r.published_revision,0),
    'policySnapshot',r.published_payload->'policySnapshot','defaultParameters',r.published_payload->'defaultParameters');
END $$;
CREATE OR REPLACE FUNCTION public.load_policy_current(country text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.load_policy_current(country,NULL::uuid)
$$;

CREATE FUNCTION public.load_policy_admin_state(country text, selected_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.load_policy_state%ROWTYPE; state jsonb;
BEGIN
  IF country IS NULL OR country !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'LOAD_POLICY_COUNTRY_INVALID'; END IF;
  SELECT * INTO r FROM public.load_policy_state
    WHERE country_code=country AND (CASE WHEN selected_id IS NULL THEN system_default ELSE policy_id=selected_id END);
  state:=jsonb_build_object('countryCode',country,'policyId',r.policy_id,
    'revision',COALESCE(r.revision,0),'draft',r.draft_payload,
    'current',public.load_policy_current(country,selected_id));
  IF r.named_configuration THEN state:=state||jsonb_build_object('name',r.configuration_name,'systemDefault',r.system_default); END IF;
  RETURN state||jsonb_build_object('previewDigest',
    CASE WHEN r.policy_id IS NULL THEN NULL ELSE encode(sha256(convert_to(state::text,'UTF8')),'hex') END);
END $$;
CREATE OR REPLACE FUNCTION public.load_policy_admin_state(country text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.load_policy_admin_state(country,NULL::uuid)
$$;

CREATE FUNCTION public.load_policy_configurations(country text, admin_view boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE items jsonb; default_id uuid;
BEGIN
  IF country IS NULL OR country !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'LOAD_POLICY_COUNTRY_INVALID'; END IF;
  SELECT policy_id INTO default_id FROM public.load_policy_state
    WHERE country_code=country AND system_default AND published_payload IS NOT NULL;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('policyId',policy_id,'name',configuration_name,
    'systemDefault',system_default,'current',public.load_policy_current(country,policy_id))
    || CASE WHEN admin_view THEN jsonb_build_object('revision',revision,'draft',draft_payload) ELSE '{}'::jsonb END
    ORDER BY configuration_name,policy_id),'[]'::jsonb) INTO items
    FROM public.load_policy_state WHERE country_code=country AND (admin_view OR published_payload IS NOT NULL);
  RETURN jsonb_build_object('countryCode',country,'systemDefaultId',default_id,'items',items);
END $$;

CREATE OR REPLACE FUNCTION public.load_policy_write(action text,country text,request jsonb,actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.load_policy_state%ROWTYPE; value jsonb; keys text[]; required_keys text[];
        selected_id uuid; named boolean; designate boolean;
BEGIN
  IF country IS NULL OR country !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'LOAD_POLICY_COUNTRY_INVALID'; END IF;
  IF actor IS NULL OR actor='00000000-0000-0000-0000-000000000000'::uuid
    OR jsonb_typeof(request) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
  IF action IS NULL OR action NOT IN ('create','save','publish','stop','delete') THEN RAISE EXCEPTION 'LOAD_POLICY_ACTION_INVALID'; END IF;
  named:=request ? 'name' OR request ? 'systemDefault';
  SELECT array_agg(key ORDER BY key) INTO keys FROM jsonb_object_keys(request) key;
  required_keys:=CASE action
    WHEN 'create' THEN CASE WHEN named THEN ARRAY['defaultParameters','name','policy','systemDefault'] ELSE ARRAY['defaultParameters','policy'] END
    WHEN 'save' THEN CASE WHEN named THEN ARRAY['defaultParameters','expectedPolicyId','expectedRevision','name','policy','systemDefault'] ELSE ARRAY['defaultParameters','expectedPolicyId','expectedRevision','policy'] END
    WHEN 'delete' THEN ARRAY['expectedPolicyId','expectedRevision','previewDigest']
    ELSE ARRAY['expectedPolicyId','expectedRevision'] END;
  IF keys IS DISTINCT FROM required_keys THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
  IF action IN ('create','save') THEN
    IF named AND (jsonb_typeof(request->'name') IS DISTINCT FROM 'string'
      OR length(btrim(request->>'name')) NOT BETWEEN 1 AND 120 OR btrim(request->>'name')<>request->>'name'
      OR jsonb_typeof(request->'systemDefault') IS DISTINCT FROM 'boolean') THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
    value:=request-'expectedPolicyId'-'expectedRevision';
    IF NOT public.load_policy_valid_draft(value-'name'-'systemDefault')
      OR (value->'defaultParameters' ? 'productionCalendar' AND value->'defaultParameters'->'productionCalendar'->>'countryCode' IS DISTINCT FROM country)
      THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
  END IF;
  IF action<>'create' THEN
    IF jsonb_typeof(request->'expectedPolicyId') IS DISTINCT FROM 'string'
      OR request->>'expectedPolicyId' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      OR jsonb_typeof(request->'expectedRevision') IS DISTINCT FROM 'number'
      OR request->>'expectedRevision' !~ '^[1-9][0-9]*$' THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
    selected_id:=(request->>'expectedPolicyId')::uuid;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('LOAD_POLICY:'||country,0));
  SELECT * INTO r FROM public.load_policy_state WHERE country_code=country AND policy_id=selected_id FOR UPDATE;
  IF action='create' THEN
    IF NOT named AND EXISTS(SELECT 1 FROM public.load_policy_state WHERE country_code=country) THEN RAISE EXCEPTION 'LOAD_POLICY_EXISTS'; END IF;
    selected_id:=gen_random_uuid();
    INSERT INTO public.load_policy_state(country_code,policy_id,revision,published_revision,draft_payload,updated_by,configuration_name,system_default,named_configuration)
      VALUES(country,selected_id,1,0,value,actor,COALESCE(request->>'name','系统默认配置'),NOT named,named);
  ELSE
    IF NOT FOUND THEN RAISE EXCEPTION 'LOAD_POLICY_NOT_FOUND'; END IF;
    IF (request->>'expectedRevision')::numeric<>r.revision THEN RAISE EXCEPTION 'LOAD_POLICY_REVISION_CONFLICT'; END IF;
    CASE action
      WHEN 'save' THEN
        UPDATE public.load_policy_state SET draft_payload=value,revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
          WHERE policy_id=selected_id;
      WHEN 'publish' THEN
        IF r.draft_payload IS NULL THEN RAISE EXCEPTION 'LOAD_POLICY_DRAFT_MISSING'; END IF;
        IF NOT public.load_policy_valid_draft(r.draft_payload-'name'-'systemDefault')
          OR (r.draft_payload->'defaultParameters' ? 'productionCalendar' AND r.draft_payload->'defaultParameters'->'productionCalendar'->>'countryCode' IS DISTINCT FROM country)
          THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
        designate:=COALESCE((r.draft_payload->>'systemDefault')::boolean,r.system_default);
        IF designate THEN UPDATE public.load_policy_state SET system_default=false WHERE country_code=country AND system_default; END IF;
        UPDATE public.load_policy_state SET
          configuration_name=COALESCE(r.draft_payload->>'name',r.configuration_name),system_default=designate,
          published_payload=jsonb_build_object('policySnapshot',r.draft_payload->'policy'||jsonb_build_object('policyId',r.policy_id,'policyVersion',(r.published_revision+1)::text),
            'defaultParameters',r.draft_payload->'defaultParameters'),
          draft_payload=NULL,published_revision=published_revision+1,revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
          WHERE policy_id=selected_id;
      WHEN 'stop' THEN
        UPDATE public.load_policy_state SET published_payload=NULL,
          published_revision=published_revision+CASE WHEN published_payload IS NULL THEN 0 ELSE 1 END,
          revision=revision+1,updated_by=actor,updated_at=clock_timestamp() WHERE policy_id=selected_id;
      WHEN 'delete' THEN
        IF jsonb_typeof(request->'previewDigest') IS DISTINCT FROM 'string' OR request->>'previewDigest' !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
        IF request->>'previewDigest' IS DISTINCT FROM public.load_policy_admin_state(country,selected_id)->>'previewDigest' THEN RAISE EXCEPTION 'LOAD_POLICY_DELETE_PREVIEW_CHANGED'; END IF;
        DELETE FROM public.load_policy_state WHERE policy_id=selected_id;
    END CASE;
  END IF;
  RETURN public.load_policy_admin_state(country,selected_id);
END $$;

ALTER FUNCTION public.load_policy_current(text,uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.load_policy_admin_state(text,uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.load_policy_configurations(text,boolean) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.load_policy_current(text,uuid),public.load_policy_admin_state(text,uuid),public.load_policy_configurations(text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.load_policy_current(text,uuid),public.load_policy_admin_state(text,uuid),public.load_policy_configurations(text,boolean) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000050_load_policy_configurations');
COMMIT;
