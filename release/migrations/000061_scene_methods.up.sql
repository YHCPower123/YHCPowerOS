BEGIN;

-- Internal parameter validation, never a professional calculation executor.
CREATE FUNCTION public.scene_methods_valid_configuration(v jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE m jsonb; p jsonb;
BEGIN
  IF jsonb_typeof(v) IS DISTINCT FROM 'object' OR NOT (v ? 'methods')
    OR (SELECT count(*) FROM jsonb_object_keys(v)) <> 1 THEN RETURN false; END IF;
  IF jsonb_typeof(v->'methods') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(v->'methods') > 1 THEN RETURN false; END IF;
  FOR m IN SELECT jsonb_array_elements(v->'methods') LOOP
    IF jsonb_typeof(m) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
    IF (SELECT count(*) FROM jsonb_object_keys(m)) <> 2 OR NOT (m ? 'parameters')
      OR m->>'methodId' IS DISTINCT FROM 'PV_AREA' THEN RETURN false; END IF;
    p := m->'parameters';
    IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
    IF (SELECT count(*) FROM jsonb_object_keys(p)) <> 2
      OR jsonb_typeof(p->'areaUtilizationRatio') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p->'projectionFactor') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    IF NOT COALESCE(p->>'areaUtilizationRatio' ~ '^[0-9]{1,30}(\.[0-9]{1,12})?$',false)
      OR NOT COALESCE(p->>'projectionFactor' ~ '^[0-9]{1,30}(\.[0-9]{1,12})?$',false)
      THEN RETURN false; END IF;
    IF (p->>'areaUtilizationRatio')::numeric <= 0 OR (p->>'areaUtilizationRatio')::numeric > 1
      OR (p->>'projectionFactor')::numeric <= 0 THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;
ALTER FUNCTION public.scene_methods_valid_configuration(jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.scene_methods_valid_configuration(jsonb) FROM PUBLIC,yhcpower_runtime;

-- One current published parameter value; editable draft is not consumer supply.
CREATE TABLE public.scene_method_state (
  country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  scene_id text NOT NULL REFERENCES public.product_scene_reference(scene_id),
  revision bigint NOT NULL CHECK (revision > 0),
  draft jsonb,
  current_record jsonb,
  distribution_revision bigint CHECK(distribution_revision BETWEEN 1 AND 9007199254740991),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(country_code,scene_id),
  CHECK (draft IS NULL OR public.scene_methods_valid_configuration(draft))
);
ALTER TABLE public.scene_method_state OWNER TO yhcpower_app;
REVOKE ALL ON TABLE public.scene_method_state FROM PUBLIC,yhcpower_runtime;

CREATE TABLE public.scene_method_clock (
  country_code text PRIMARY KEY CHECK(country_code IN ('CN','VN')),
  revision bigint NOT NULL CHECK(revision BETWEEN 0 AND 9007199254740991)
);
ALTER TABLE public.scene_method_clock OWNER TO yhcpower_app;
REVOKE ALL ON TABLE public.scene_method_clock FROM PUBLIC,yhcpower_runtime;

CREATE FUNCTION public.scene_methods_head(country text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE rev bigint;
BEGIN
  IF country IS NULL OR country NOT IN ('CN','VN') THEN RAISE EXCEPTION 'SCENE_METHODS_INPUT_INVALID'; END IF;
  SELECT revision INTO rev FROM public.scene_method_clock WHERE country_code=country;
  RETURN jsonb_build_object('countryCode',country,'methodRevision',COALESCE(rev,0));
END $$;
ALTER FUNCTION public.scene_methods_head(text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.scene_methods_head(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.scene_methods_head(text) TO yhcpower_runtime;

CREATE FUNCTION public.scene_methods_changes(country text,after_revision bigint,through_revision bigint,page_limit int) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE rev bigint; entries jsonb; more boolean; next_revision bigint;
BEGIN
  IF country IS NULL OR country NOT IN ('CN','VN') OR after_revision IS NULL OR through_revision IS NULL
    OR page_limit IS NULL OR after_revision<0 OR after_revision>through_revision
    OR through_revision>9007199254740991 OR page_limit NOT BETWEEN 1 AND 200
    THEN RAISE EXCEPTION 'SCENE_METHODS_INPUT_INVALID'; END IF;
  SELECT revision INTO rev FROM public.scene_method_clock WHERE country_code=country FOR SHARE;
  IF COALESCE(rev,0)<>through_revision THEN RAISE EXCEPTION 'SCENE_METHODS_TARGET_CHANGED'; END IF;
  -- Current values only; replaced erroneous values are not a shadow supply history.
  SELECT count(*)>page_limit INTO more FROM public.scene_method_state
    WHERE country_code=country AND distribution_revision>after_revision AND distribution_revision<=through_revision;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('revision',distribution_revision,'record',current_record)
    ORDER BY distribution_revision),'[]'::jsonb),max(distribution_revision) INTO entries,next_revision
    FROM (SELECT distribution_revision,current_record FROM public.scene_method_state
      WHERE country_code=country AND distribution_revision>after_revision AND distribution_revision<=through_revision
      ORDER BY distribution_revision LIMIT page_limit) q;
  IF NOT more THEN next_revision:=through_revision; END IF;
  RETURN jsonb_build_object('countryCode',country,'revision',through_revision,'nextRevision',next_revision,
    'hasMore',more,'items',entries);
END $$;
ALTER FUNCTION public.scene_methods_changes(text,bigint,bigint,int) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.scene_methods_changes(text,bigint,bigint,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.scene_methods_changes(text,bigint,bigint,int) TO yhcpower_runtime;

CREATE FUNCTION public.scene_methods_state(country text,identity text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE result jsonb;
BEGIN
  IF country IS NULL OR country !~ '^[A-Z]{2}$' OR identity IS NULL OR btrim(identity)=''
    THEN RAISE EXCEPTION 'SCENE_METHODS_INPUT_INVALID'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.product_scene_reference WHERE scene_id=identity)
    THEN RAISE EXCEPTION 'SCENE_NOT_FOUND'; END IF;
  SELECT jsonb_build_object('countryCode',country_code,'sceneId',scene_id,'revision',revision,
    'draft',draft,'current',current_record) INTO result
    FROM public.scene_method_state WHERE country_code=country AND scene_id=identity;
  RETURN COALESCE(result,jsonb_build_object('countryCode',country,'sceneId',identity,
    'revision',0,'draft',NULL,'current',NULL));
END $$;
ALTER FUNCTION public.scene_methods_state(text,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.scene_methods_state(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.scene_methods_state(text,text) TO yhcpower_runtime;

CREATE FUNCTION public.scene_methods_write(action text,country text,identity text,
  expected_revision bigint,configuration jsonb,actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.scene_method_state%ROWTYPE; ref jsonb; published jsonb; new_revision bigint; distributed bigint;
BEGIN
  IF country IS NULL OR country !~ '^[A-Z]{2}$' OR identity IS NULL OR btrim(identity)=''
    OR actor IS NULL OR (expected_revision IS NOT NULL AND expected_revision<1)
    OR action IS NULL OR action NOT IN ('save','publish')
    THEN RAISE EXCEPTION 'SCENE_METHODS_INPUT_INVALID'; END IF;
  -- The pre-existing reference row serializes even the initial absent state.
  SELECT reference INTO ref FROM public.product_scene_reference WHERE scene_id=identity FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SCENE_NOT_FOUND'; END IF;
  IF action='save' THEN
    IF NOT COALESCE(public.scene_methods_valid_configuration(configuration),false)
      THEN RAISE EXCEPTION 'SCENE_METHODS_INPUT_INVALID'; END IF;
    IF jsonb_array_length(configuration->'methods')>0 AND ref->>'modelCode' IS DISTINCT FROM 'PV'
      THEN RAISE EXCEPTION 'SCENE_METHOD_MODEL_MISMATCH'; END IF;
  ELSIF configuration IS NOT NULL AND configuration <> 'null'::jsonb THEN
    RAISE EXCEPTION 'SCENE_METHODS_INPUT_INVALID';
  END IF;
  SELECT * INTO s FROM public.scene_method_state WHERE country_code=country AND scene_id=identity FOR UPDATE;
  IF s.revision IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'SCENE_METHODS_REVISION_CONFLICT'; END IF;
  new_revision := COALESCE(s.revision,0)+1;
  IF action='save' THEN
    INSERT INTO public.scene_method_state(country_code,scene_id,revision,draft,updated_by)
      VALUES(country,identity,new_revision,configuration,actor)
      ON CONFLICT(country_code,scene_id) DO UPDATE SET revision=EXCLUDED.revision,
        draft=EXCLUDED.draft,updated_by=EXCLUDED.updated_by,updated_at=now();
  ELSE
    IF s.draft IS NULL THEN RAISE EXCEPTION 'SCENE_METHODS_DRAFT_MISSING'; END IF;
    INSERT INTO public.scene_method_clock(country_code,revision) VALUES(country,1)
      ON CONFLICT(country_code) DO UPDATE SET revision=public.scene_method_clock.revision+1
      RETURNING revision INTO distributed;
    published := jsonb_build_object('sceneId',identity,'countryCode',country,
      'revision',COALESCE((s.current_record->>'revision')::bigint,0)+1,
      'configurationVersion',gen_random_uuid()::text,'configuration',s.draft);
    UPDATE public.scene_method_state SET revision=new_revision,draft=NULL,current_record=published,distribution_revision=distributed,
      updated_by=actor,updated_at=now() WHERE country_code=country AND scene_id=identity;
  END IF;
  RETURN public.scene_methods_state(country,identity);
END $$;
ALTER FUNCTION public.scene_methods_write(text,text,text,bigint,jsonb,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.scene_methods_write(text,text,text,bigint,jsonb,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.scene_methods_write(text,text,text,bigint,jsonb,uuid) TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES('000061_scene_methods');
COMMIT;
