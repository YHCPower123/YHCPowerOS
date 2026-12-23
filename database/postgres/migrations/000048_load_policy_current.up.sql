BEGIN;

-- One mutable draft and one current formal payload per country, no history supply.
CREATE TABLE public.load_policy_state (
  country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  policy_code text NOT NULL DEFAULT 'LOAD_SIMULATION' CHECK (policy_code = 'LOAD_SIMULATION'),
  policy_id uuid NOT NULL UNIQUE,
  revision bigint NOT NULL CHECK (revision > 0),
  published_revision bigint NOT NULL CHECK (published_revision >= 0),
  draft_payload jsonb,
  published_payload jsonb,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (country_code, policy_code),
  CHECK (published_payload IS NULL OR published_revision > 0)
);
ALTER TABLE public.load_policy_state OWNER TO yhcpower_app;
REVOKE ALL ON public.load_policy_state FROM PUBLIC, yhcpower_runtime;

-- Private helper: SQL callers cannot bypass the same fixed initialization bounds.
CREATE FUNCTION public.load_policy_valid_draft(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p jsonb; d jsonb; k text; limits text[]; a text; b text;
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'object'
    OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(value) key)
       IS DISTINCT FROM ARRAY['defaultParameters','policy'] THEN RETURN false; END IF;
  p := value->'policy';
  d := value->'defaultParameters';
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(d) IS DISTINCT FROM 'object'
    OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p) key)
      IS DISTINCT FROM ARRAY['afternoon','distribution','evening','initializationAlgorithm','loadAlgorithmVersion','night','ratioDecimalPlaces']
    OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(d) key)
      IS DISTINCT FROM ARRAY['productionSchedule'] THEN RETURN false; END IF;
  IF p->>'loadAlgorithmVersion' IS DISTINCT FROM '5.0.0'
    OR p->>'initializationAlgorithm' IS DISTINCT FROM 'SHA256_TRIANGLE_V1'
    OR p->>'distribution' IS DISTINCT FROM 'SYMMETRIC_TRIANGLE'
    OR p->'ratioDecimalPlaces' IS DISTINCT FROM '6'::jsonb
    OR p->>'ratioDecimalPlaces' IS DISTINCT FROM '6'
    OR jsonb_typeof(p->'loadAlgorithmVersion') <> 'string'
    OR jsonb_typeof(p->'initializationAlgorithm') <> 'string'
    OR jsonb_typeof(p->'distribution') <> 'string' THEN RETURN false; END IF;
  FOREACH k IN ARRAY ARRAY['afternoon','evening','night'] LOOP
    IF jsonb_typeof(p->k) IS DISTINCT FROM 'object'
      OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p->k) key)
        IS DISTINCT FROM ARRAY['high','low']
      OR jsonb_typeof(p->k->'low') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p->k->'high') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    a := p->k->>'low'; b := p->k->>'high';
    IF a !~ '^[0-9]+(\.[0-9]{1,6})?$' OR b !~ '^[0-9]+(\.[0-9]{1,6})?$' THEN RETURN false; END IF;
    limits := CASE k WHEN 'afternoon' THEN ARRAY['0.9','1.1']
                    WHEN 'evening' THEN ARRAY['0.7','0.9'] ELSE ARRAY['0.6','0.8'] END;
    IF a::numeric <> limits[1]::numeric OR b::numeric <> limits[2]::numeric THEN RETURN false; END IF;
  END LOOP;
  d := d->'productionSchedule';
  IF jsonb_typeof(d) IS DISTINCT FROM 'object'
    OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(d) key)
      IS DISTINCT FROM ARRAY['holidayDailyVariation','holidayHourlyVariation','nonProductionLoadRatio','normalDailyVariation','normalHourlyVariation'] THEN RETURN false; END IF;
  FOR k IN SELECT jsonb_object_keys(d) LOOP
    IF jsonb_typeof(d->k) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    a := d->>k;
    IF a !~ '^[0-9]+(\.[0-9]{1,6})?$' THEN RETURN false; END IF;
    IF a::numeric < 0 OR a::numeric > (CASE k WHEN 'nonProductionLoadRatio' THEN 1 ELSE 0.5 END) THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;

CREATE FUNCTION public.load_policy_current(country text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.load_policy_state%ROWTYPE;
BEGIN
  IF country IS NULL OR country !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'LOAD_POLICY_COUNTRY_INVALID'; END IF;
  SELECT * INTO r FROM public.load_policy_state WHERE country_code=country AND policy_code='LOAD_SIMULATION';
  RETURN jsonb_build_object('contractVersion','1.0.0','countryCode',country,
    'scope',jsonb_build_object('scopeType','GLOBAL','ownerOemId',NULL),
    'status',CASE WHEN r.published_payload IS NULL THEN 'MISSING' ELSE 'PUBLISHED' END,
    'revision',COALESCE(r.published_revision,0),
    'policySnapshot',r.published_payload->'policySnapshot','defaultParameters',r.published_payload->'defaultParameters');
END $$;

CREATE FUNCTION public.load_policy_admin_state(country text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.load_policy_state%ROWTYPE; state jsonb;
BEGIN
  IF country IS NULL OR country !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'LOAD_POLICY_COUNTRY_INVALID'; END IF;
  SELECT * INTO r FROM public.load_policy_state WHERE country_code=country AND policy_code='LOAD_SIMULATION';
  state := jsonb_build_object('countryCode',country,'policyId',r.policy_id,
    'revision',COALESCE(r.revision,0),'draft',r.draft_payload,'current',public.load_policy_current(country));
  RETURN state || jsonb_build_object('previewDigest',
    CASE WHEN r.policy_id IS NULL THEN NULL ELSE encode(sha256(convert_to(state::text,'UTF8')),'hex') END);
END $$;

CREATE FUNCTION public.load_policy_write(action text, country text, request jsonb, actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.load_policy_state%ROWTYPE; value jsonb; keys text[]; required_keys text[]; current_state jsonb;
BEGIN
  IF country IS NULL OR country !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'LOAD_POLICY_COUNTRY_INVALID'; END IF;
  IF actor IS NULL OR actor='00000000-0000-0000-0000-000000000000'::uuid
    OR jsonb_typeof(request) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
  IF action IS NULL OR action NOT IN ('create','save','publish','stop','delete') THEN RAISE EXCEPTION 'LOAD_POLICY_ACTION_INVALID'; END IF;
  SELECT array_agg(key ORDER BY key) INTO keys FROM jsonb_object_keys(request) key;
  required_keys := CASE action
    WHEN 'create' THEN ARRAY['defaultParameters','policy']
    WHEN 'save' THEN ARRAY['defaultParameters','expectedPolicyId','expectedRevision','policy']
    WHEN 'delete' THEN ARRAY['expectedPolicyId','expectedRevision','previewDigest']
    ELSE ARRAY['expectedPolicyId','expectedRevision'] END;
  IF keys IS DISTINCT FROM required_keys THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
  IF action IN ('create','save') THEN
    value := jsonb_build_object('policy',request->'policy','defaultParameters',request->'defaultParameters');
    IF NOT public.load_policy_valid_draft(value) THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
  END IF;
  IF action <> 'create' THEN
    IF jsonb_typeof(request->'expectedPolicyId') IS DISTINCT FROM 'string'
      OR request->>'expectedPolicyId' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      OR jsonb_typeof(request->'expectedRevision') IS DISTINCT FROM 'number'
      OR request->>'expectedRevision' !~ '^[1-9][0-9]*$' THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
    IF action='delete' AND (jsonb_typeof(request->'previewDigest') IS DISTINCT FROM 'string'
      OR request->>'previewDigest' !~ '^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('LOAD_POLICY:'||country,0));
  SELECT * INTO r FROM public.load_policy_state WHERE country_code=country AND policy_code='LOAD_SIMULATION' FOR UPDATE;
  IF action='create' THEN
    IF FOUND THEN RAISE EXCEPTION 'LOAD_POLICY_EXISTS'; END IF;
    INSERT INTO public.load_policy_state(country_code,policy_id,revision,published_revision,draft_payload,updated_by)
      VALUES(country,gen_random_uuid(),1,0,value,actor);
  ELSE
    IF NOT FOUND THEN RAISE EXCEPTION 'LOAD_POLICY_NOT_FOUND'; END IF;
    IF request->>'expectedPolicyId' <> r.policy_id::text OR (request->>'expectedRevision')::numeric <> r.revision
      THEN RAISE EXCEPTION 'LOAD_POLICY_REVISION_CONFLICT'; END IF;
    CASE action
      WHEN 'save' THEN
        UPDATE public.load_policy_state SET draft_payload=value,revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
          WHERE country_code=country AND policy_code='LOAD_SIMULATION';
      WHEN 'publish' THEN
        IF r.draft_payload IS NULL THEN RAISE EXCEPTION 'LOAD_POLICY_DRAFT_MISSING'; END IF;
        UPDATE public.load_policy_state SET
          published_payload=jsonb_build_object('policySnapshot',r.draft_payload->'policy' ||
            jsonb_build_object('policyId',r.policy_id,'policyVersion',(r.published_revision+1)::text),
            'defaultParameters',r.draft_payload->'defaultParameters'),
          draft_payload=NULL,published_revision=published_revision+1,revision=revision+1,
          updated_by=actor,updated_at=clock_timestamp()
          WHERE country_code=country AND policy_code='LOAD_SIMULATION';
      WHEN 'stop' THEN
        UPDATE public.load_policy_state SET published_payload=NULL,
          published_revision=published_revision+CASE WHEN published_payload IS NULL THEN 0 ELSE 1 END,
          revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
          WHERE country_code=country AND policy_code='LOAD_SIMULATION';
      WHEN 'delete' THEN
        current_state := public.load_policy_admin_state(country);
        IF request->>'previewDigest' IS DISTINCT FROM current_state->>'previewDigest'
          THEN RAISE EXCEPTION 'LOAD_POLICY_DELETE_PREVIEW_CHANGED'; END IF;
        DELETE FROM public.load_policy_state WHERE country_code=country AND policy_code='LOAD_SIMULATION';
    END CASE;
  END IF;
  RETURN public.load_policy_admin_state(country);
END $$;

ALTER FUNCTION public.load_policy_valid_draft(jsonb) OWNER TO yhcpower_app;
ALTER FUNCTION public.load_policy_current(text) OWNER TO yhcpower_app;
ALTER FUNCTION public.load_policy_admin_state(text) OWNER TO yhcpower_app;
ALTER FUNCTION public.load_policy_write(text,text,jsonb,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.load_policy_valid_draft(jsonb) FROM PUBLIC, yhcpower_runtime;
REVOKE ALL ON FUNCTION public.load_policy_current(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.load_policy_admin_state(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.load_policy_write(text,text,jsonb,uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.load_policy_current(text),public.load_policy_admin_state(text),
  public.load_policy_write(text,text,jsonb,uuid) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000048_load_policy_current');
COMMIT;
