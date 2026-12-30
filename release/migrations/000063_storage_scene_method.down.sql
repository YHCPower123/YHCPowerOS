BEGIN;

-- A future storage union must not be silently converted to PV/empty on down.
-- This check does not delete or rewrite any saved or current configuration.
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.scene_method_state
    WHERE COALESCE(draft->'methods','[]'::jsonb) @> '[{"methodId":"STORAGE_SEVEN_TIER"}]'::jsonb
       OR COALESCE(current_record->'configuration'->'methods','[]'::jsonb) @> '[{"methodId":"STORAGE_SEVEN_TIER"}]'::jsonb) THEN
    RAISE EXCEPTION 'SCENE_METHODS_ROLLBACK_HAS_STORAGE_DATA';
  END IF;
END $$;

-- Never leave saved independent generation values unreadable by predecessor.
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.scene_method_state
    WHERE draft ? 'pvGeneration' OR current_record->'configuration' ? 'pvGeneration') THEN
    RAISE EXCEPTION 'SCENE_METHODS_ROLLBACK_HAS_GENERATION_DATA';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.scene_methods_valid_configuration(v jsonb) RETURNS boolean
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
      OR NOT COALESCE(p->>'projectionFactor' ~ '^[0-9]{1,30}(\.[0-9]{1,12})?$',false) THEN RETURN false; END IF;
    IF (p->>'areaUtilizationRatio')::numeric <= 0 OR (p->>'areaUtilizationRatio')::numeric > 1
      OR (p->>'projectionFactor')::numeric <= 0 THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;

-- Restore the predecessor function only; tables, revisions, current values and
-- distribution clocks stay intact. Existing owner/ACL are retained by replace.
CREATE OR REPLACE FUNCTION public.scene_methods_write(action text,country text,identity text,
  expected_revision bigint,configuration jsonb,actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.scene_method_state%ROWTYPE; ref jsonb; published jsonb; new_revision bigint; distributed bigint;
BEGIN
  IF country IS NULL OR country !~ '^[A-Z]{2}$' OR identity IS NULL OR btrim(identity)=''
    OR actor IS NULL OR (expected_revision IS NOT NULL AND expected_revision<1)
    OR action IS NULL OR action NOT IN ('save','publish')
    THEN RAISE EXCEPTION 'SCENE_METHODS_INPUT_INVALID'; END IF;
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

DELETE FROM public.schema_migration WHERE version='000063_storage_scene_method';
COMMIT;
