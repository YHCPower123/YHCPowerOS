BEGIN;
-- Rollback restores prior validators only; selected configurations and private data are retained.
CREATE OR REPLACE FUNCTION public.product_scene_configuration_validate(value jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE ref jsonb; role text; refs jsonb; item jsonb; product jsonb;
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'object'
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(value) key WHERE key NOT IN
      ('configurationId','baseSceneId','ownership','ownerUserId','revision','status','reference','roles','ruleVersion','updatedBy'))
    OR jsonb_typeof(value->'configurationId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(value->'baseSceneId') IS DISTINCT FROM 'string'
    OR length(value->>'baseSceneId') NOT BETWEEN 1 AND 160
    OR value->>'ownership' IS DISTINCT FROM 'PLATFORM' OR value->'ownerUserId' IS DISTINCT FROM 'null'::jsonb
    OR jsonb_typeof(value->'revision') IS DISTINCT FROM 'number' OR COALESCE(value->>'revision','') !~ '^[1-9][0-9]*$'
    OR value->>'status' NOT IN ('DRAFT','PUBLISHED')
    OR jsonb_typeof(value->'updatedBy') IS DISTINCT FROM 'string' OR btrim(value->>'updatedBy')=''
    OR jsonb_typeof(value->'ruleVersion') IS DISTINCT FROM 'string' OR btrim(value->>'ruleVersion')=''
    OR jsonb_typeof(value->'roles') IS DISTINCT FROM 'object'
  THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  PERFORM (value->>'configurationId')::uuid;
  SELECT reference INTO ref FROM public.product_scene_reference WHERE scene_id=value->>'baseSceneId';
  IF ref IS NULL THEN RAISE EXCEPTION 'SCENE_NOT_FOUND'; END IF;
  IF value->'reference' IS DISTINCT FROM ref OR (SELECT count(*) FROM jsonb_object_keys(value->'roles'))>20
    THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  FOR role,refs IN SELECT * FROM jsonb_each(value->'roles') LOOP
    IF NOT ((ref->'roles') ? role) OR jsonb_typeof(refs) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    IF jsonb_array_length(refs)>200 OR (SELECT count(*)<>count(DISTINCT x) FROM jsonb_array_elements(refs) x)
      THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    FOR item IN SELECT jsonb_array_elements(refs) LOOP
      IF jsonb_typeof(item) IS DISTINCT FROM 'object'
        OR EXISTS(SELECT 1 FROM jsonb_object_keys(item) key WHERE key NOT IN ('productId','ownership','ownerUserId'))
        OR jsonb_typeof(item->'productId') IS DISTINCT FROM 'string' OR length(item->>'productId') NOT BETWEEN 1 AND 160
        OR btrim(item->>'productId')='' OR item->>'ownership' IS DISTINCT FROM 'PLATFORM'
        OR item->'ownerUserId' IS DISTINCT FROM 'null'::jsonb
      THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
      IF COALESCE(ref->'manualOnlyProductIds','[]'::jsonb) ? (item->>'productId') THEN RAISE EXCEPTION 'SCENE_REFERENCE_CONFLICT'; END IF;
      SELECT current_record INTO product FROM public.product_catalog_state WHERE product_id=item->>'productId';
      IF product IS NULL OR product->>'status' IS DISTINCT FROM 'PUBLISHED'
        OR product->'draft'->>'category' IS DISTINCT FROM (CASE WHEN role LIKE 'PV_INVERTER_%' THEN 'PV_INVERTER' ELSE role END)
      THEN RAISE EXCEPTION 'SCENE_REFERENCE_CONFLICT'; END IF;
    END LOOP;
  END LOOP;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID';
END $$;
ALTER FUNCTION public.product_scene_configuration_validate(jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_scene_configuration_validate(jsonb) FROM PUBLIC,yhcpower_runtime;

CREATE OR REPLACE FUNCTION public.product_scene_private_validate(owner uuid,draft jsonb,previous jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE reference jsonb; current_reference jsonb; role text; refs jsonb; item jsonb; product jsonb; preserved boolean;
BEGIN
  IF jsonb_typeof(draft) IS DISTINCT FROM 'object'
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(draft) key WHERE key NOT IN ('baseSceneId','reference','roles'))
    OR jsonb_typeof(draft->'baseSceneId') IS DISTINCT FROM 'string' OR length(draft->>'baseSceneId') NOT BETWEEN 1 AND 160
    OR jsonb_typeof(draft->'reference') IS DISTINCT FROM 'object' OR jsonb_typeof(draft->'roles') IS DISTINCT FROM 'object'
  THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  reference:=draft->'reference';
  SELECT r.reference INTO current_reference FROM public.product_scene_reference r WHERE scene_id=draft->>'baseSceneId';
  preserved:=COALESCE(draft->>'baseSceneId'=previous->>'baseSceneId' AND reference=previous->'reference',false);
  IF reference->>'sceneId' IS DISTINCT FROM draft->>'baseSceneId'
    OR (NOT preserved AND reference IS DISTINCT FROM current_reference)
    OR (SELECT count(*) FROM jsonb_object_keys(draft->'roles'))>20 THEN RAISE EXCEPTION 'SCENE_REFERENCE_CONFLICT'; END IF;
  FOR role,refs IN SELECT * FROM jsonb_each(draft->'roles') LOOP
    IF NOT ((reference->'roles') ? role) OR jsonb_typeof(refs) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    IF jsonb_array_length(refs)>200 OR (SELECT count(*)<>count(DISTINCT x) FROM jsonb_array_elements(refs) x)
      THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    FOR item IN SELECT jsonb_array_elements(refs) LOOP
      IF jsonb_typeof(item) IS DISTINCT FROM 'object'
        OR EXISTS(SELECT 1 FROM jsonb_object_keys(item) key WHERE key NOT IN ('productId','ownership','ownerUserId'))
        OR jsonb_typeof(item->'productId') IS DISTINCT FROM 'string' OR length(item->>'productId') NOT BETWEEN 1 AND 160
        OR btrim(item->>'productId')='' OR COALESCE(item->>'ownership','') NOT IN ('PLATFORM','PERSONAL')
        OR (item->>'ownership'='PLATFORM' AND item->'ownerUserId' IS DISTINCT FROM 'null'::jsonb)
        OR (item->>'ownership'='PERSONAL' AND item->>'ownerUserId' IS DISTINCT FROM owner::text)
      THEN RAISE EXCEPTION 'SCENE_REFERENCE_CONFLICT'; END IF;
      IF COALESCE(reference->'manualOnlyProductIds','[]'::jsonb) ? (item->>'productId') THEN RAISE EXCEPTION 'SCENE_REFERENCE_CONFLICT'; END IF;
      IF preserved AND COALESCE(previous->'roles'->role,'[]'::jsonb) @> jsonb_build_array(item) THEN CONTINUE; END IF;
      IF item->>'ownership'='PLATFORM' THEN
        SELECT current_record INTO product FROM public.product_catalog_state WHERE product_id=item->>'productId';
        IF product IS NULL OR product->>'status' IS DISTINCT FROM 'PUBLISHED' THEN RAISE EXCEPTION 'SCENE_REFERENCE_CONFLICT'; END IF;
      ELSE
        SELECT jsonb_build_object('draft',p.draft,'origin',p.origin) INTO product FROM public.product_private_state p
          WHERE owner_user_id=owner AND product_id=(item->>'productId')::uuid AND NOT deleted;
        IF product IS NULL OR COALESCE(reference->'manualOnlyProductIds','[]'::jsonb) ? (product->'origin'->>'productId')
          THEN RAISE EXCEPTION 'SCENE_REFERENCE_CONFLICT'; END IF;
      END IF;
      IF product->'draft'->>'category' IS DISTINCT FROM (CASE WHEN role LIKE 'PV_INVERTER_%' THEN 'PV_INVERTER' ELSE role END)
        THEN RAISE EXCEPTION 'SCENE_REFERENCE_CONFLICT'; END IF;
    END LOOP;
  END LOOP;
END $$;
ALTER FUNCTION public.product_scene_private_validate(uuid,jsonb,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_scene_private_validate(uuid,jsonb,jsonb) FROM PUBLIC,yhcpower_runtime;
DELETE FROM public.schema_migration WHERE version='000069_scene_configuration_manual_selection';
COMMIT;

