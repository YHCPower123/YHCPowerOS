BEGIN;
-- Admin projection only: existing platform/private scene truth and public account fields.
-- Authorization stays at the original highest-admin + MAINTAIN application boundary.
CREATE FUNCTION public.product_scene_admin_list(value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE page_limit integer; page_offset bigint; wanted_owner uuid; result jsonb;
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'object'
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(value) key WHERE key NOT IN
      ('ownership','ownerUserId','userSearch','modelCode','primaryClass','baseSceneId','status','search','limit','offset'))
    OR EXISTS(SELECT 1 FROM jsonb_each(value) e WHERE e.key NOT IN ('limit','offset') AND jsonb_typeof(e.value) NOT IN ('string','null'))
    OR (value ? 'limit' AND (jsonb_typeof(value->'limit')<>'number' OR value->>'limit' !~ '^[0-9]+$'))
    OR (value ? 'offset' AND (jsonb_typeof(value->'offset')<>'number' OR value->>'offset' !~ '^[0-9]+$'))
  THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  page_limit:=COALESCE((value->>'limit')::integer,50);page_offset:=COALESCE((value->>'offset')::bigint,0);
  wanted_owner:=(value->>'ownerUserId')::uuid;
  IF page_limit NOT BETWEEN 1 AND 200 OR page_offset<0 OR page_offset>9007199254740991
    OR length(value->>'search')>500 OR length(value->>'userSearch')>500 OR length(value->>'baseSceneId')>160
    OR (value->>'modelCode' IS NOT NULL AND value->>'modelCode' NOT IN ('PV','WIND','STORAGE','CHARGING','DIESEL'))
    OR (value->>'primaryClass' IS NOT NULL AND value->>'primaryClass' NOT IN ('户用','工商业','集中式'))
    OR (value->>'ownership' IS NOT NULL AND value->>'ownership' NOT IN ('PLATFORM','PERSONAL','TEAM'))
    OR (value->>'status' IS NOT NULL AND value->>'status' NOT IN ('DRAFT','PUBLISHED','STOPPED'))
  THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  WITH platform_rows AS (
    SELECT s.configuration_id,'PLATFORM'::text AS ownership,NULL::uuid AS owner_user_id,
      s.revision,s.draft_record->>'baseSceneId' AS base_scene_id,s.draft_record->'reference' AS reference,
      s.draft_record->'roles' AS roles,NULL::jsonb AS account,
      CASE WHEN s.current_record IS NULL OR (s.draft_record-'revision'-'status') IS DISTINCT FROM (s.current_record-'revision'-'status')
        THEN 'DRAFT' ELSE s.current_record->>'status' END AS status
    FROM public.product_scene_configuration_state s
  ), private_rows AS (
    SELECT s.configuration_id,'PERSONAL'::text AS ownership,s.owner_user_id,
      s.revision,s.draft->>'baseSceneId' AS base_scene_id,s.draft->'reference' AS reference,
      s.draft->'roles' AS roles,jsonb_build_object('userId',a.user_id,'loginName',a.login_name,'displayName',a.display_name) AS account,
      NULL::text AS status
    FROM public.product_scene_private_state s JOIN public.product_user_account a ON a.user_id=s.owner_user_id
    WHERE NOT s.deleted
  ), all_rows AS (SELECT * FROM platform_rows UNION ALL SELECT * FROM private_rows),
  selected AS MATERIALIZED (
    SELECT * FROM all_rows WHERE
      (value->>'ownership' IS NULL OR ownership=value->>'ownership')
      AND (wanted_owner IS NULL OR owner_user_id=wanted_owner)
      AND (value->>'modelCode' IS NULL OR reference->>'modelCode'=value->>'modelCode')
      AND (value->>'primaryClass' IS NULL OR reference->>'primaryClass'=value->>'primaryClass')
      AND (value->>'baseSceneId' IS NULL OR base_scene_id=value->>'baseSceneId')
      AND (value->>'status' IS NULL OR status=value->>'status')
      AND (value->>'search' IS NULL OR position(lower(value->>'search') IN lower(reference->>'name'))>0)
      AND (value->>'userSearch' IS NULL OR position(lower(value->>'userSearch') IN lower(account->>'loginName'))>0
        OR position(lower(value->>'userSearch') IN lower(account->>'displayName'))>0)
  ), page AS (SELECT * FROM selected ORDER BY ownership,owner_user_id,configuration_id LIMIT page_limit OFFSET page_offset)
  SELECT jsonb_build_object('items',COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'configurationId',configuration_id,'ownership',ownership,'ownerUserId',owner_user_id,'revision',revision,
    'status',status,'baseSceneId',base_scene_id,'reference',reference,'roles',roles,'account',account)
    ORDER BY ownership,owner_user_id,configuration_id) FROM page),'[]'::jsonb),'total',(SELECT count(*) FROM selected)) INTO result;
  RETURN result;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID';
END $$;
ALTER FUNCTION public.product_scene_admin_list(jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_scene_admin_list(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_scene_admin_list(jsonb) TO yhcpower_runtime;

CREATE FUNCTION public.product_scene_admin_private_delete(owner uuid,identity uuid,preview_digest text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.product_scene_private_state%ROWTYPE; proof jsonb; digest text;
BEGIN
  IF owner IS NULL OR identity IS NULL THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  -- Same ordering as the ordinary private save/delete path. Preview and execution
  -- never extend an old revision or guess a target account.
  PERFORM pg_advisory_xact_lock(hashtextextended('product-scene-associations',0));
  PERFORM pg_advisory_xact_lock(hashtextextended('private-scene:'||owner::text,0));
  SELECT * INTO r FROM public.product_scene_private_state WHERE owner_user_id=owner AND configuration_id=identity FOR UPDATE;
  IF r.configuration_id IS NULL OR r.deleted THEN RAISE EXCEPTION 'SCENE_PRIVATE_NOT_FOUND'; END IF;
  proof:=jsonb_build_object('ownerUserId',owner,'configurationId',identity,'revision',r.revision,'draft',r.draft);
  digest:=encode(sha256(convert_to(proof::text,'UTF8')),'hex');
  IF preview_digest IS NULL THEN RETURN jsonb_build_object('ownerUserId',owner,'configurationId',identity,'revision',r.revision,'previewDigest',digest); END IF;
  IF preview_digest IS DISTINCT FROM digest THEN RAISE EXCEPTION 'PRODUCT_DELETE_PREVIEW_CHANGED'; END IF;
  RETURN public.product_scene_private_action('delete',owner,identity,jsonb_build_object('expectedRevision',r.revision));
END $$;
ALTER FUNCTION public.product_scene_admin_private_delete(uuid,uuid,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_scene_admin_private_delete(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_scene_admin_private_delete(uuid,uuid,text) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000067_scene_admin_private_list');
COMMIT;

