BEGIN;
-- New matching configurations reference the original taxonomy; no 54-entry rewrite.
CREATE TABLE public.product_scene_configuration_state (
  configuration_id uuid PRIMARY KEY,
  base_scene_id text NOT NULL REFERENCES public.product_scene_reference(scene_id),
  revision bigint NOT NULL CHECK(revision>0),
  draft_record jsonb NOT NULL,
  current_record jsonb
);
-- Only identity/revision survive deletion for incremental cache removal.
CREATE TABLE public.product_scene_configuration_change (
  configuration_id uuid PRIMARY KEY,
  revision bigint UNIQUE NOT NULL CHECK(revision>0)
);
ALTER TABLE public.product_scene_configuration_state OWNER TO yhcpower_app;
ALTER TABLE public.product_scene_configuration_change OWNER TO yhcpower_app;
REVOKE ALL ON public.product_scene_configuration_state,public.product_scene_configuration_change FROM PUBLIC,yhcpower_runtime;

CREATE FUNCTION public.product_scene_configuration_validate(value jsonb) RETURNS void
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

CREATE FUNCTION public.product_scene_configuration_action(action text,identity text,expected_revision bigint,value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.product_scene_configuration_state%ROWTYPE; result jsonb; proof jsonb; n bigint;
  page_limit integer; page_offset bigint; wanted_admin boolean; after_revision bigint; next_revision bigint; has_more boolean;
BEGIN
  IF action='reference-list' THEN
    IF jsonb_typeof(value) IS DISTINCT FROM 'object'
      OR EXISTS(SELECT 1 FROM jsonb_object_keys(value) key WHERE key NOT IN
        ('modelCode','primaryClass','baseSceneId','search','limit','offset','throughRevision'))
      OR EXISTS(SELECT 1 FROM jsonb_each(value) e WHERE e.key IN
        ('modelCode','primaryClass','baseSceneId','search') AND jsonb_typeof(e.value) NOT IN ('string','null'))
      OR EXISTS(SELECT 1 FROM jsonb_each(value) e WHERE e.key IN ('limit','offset') AND
        (jsonb_typeof(e.value)<>'number' OR e.value::text !~ '^[0-9]+$'))
      OR (value ? 'throughRevision' AND value->'throughRevision'<>'null'::jsonb AND
        (jsonb_typeof(value->'throughRevision')<>'number' OR value->>'throughRevision' !~ '^[0-9]+$'))
    THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    page_limit:=COALESCE((value->>'limit')::integer,50); page_offset:=COALESCE((value->>'offset')::bigint,0);
    IF page_limit NOT BETWEEN 1 AND 200 OR page_offset<0 OR length(value->>'search')>500 OR length(value->>'baseSceneId')>160
      OR (value->>'modelCode' IS NOT NULL AND value->>'modelCode' NOT IN ('PV','WIND','STORAGE','CHARGING','DIESEL'))
      OR (value->>'primaryClass' IS NOT NULL AND value->>'primaryClass' NOT IN ('户用','工商业','集中式'))
    THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('product-scene-associations',0));
    SELECT revision INTO n FROM public.product_scene_clock;
    IF value->>'throughRevision' IS NOT NULL AND (value->>'throughRevision')::bigint<>n
      THEN RAISE EXCEPTION 'PRODUCT_REVISION_CONFLICT'; END IF;
    WITH selected AS MATERIALIZED (
      SELECT scene_id,reference FROM public.product_scene_reference
      WHERE (value->>'modelCode' IS NULL OR reference->>'modelCode'=value->>'modelCode')
        AND (value->>'primaryClass' IS NULL OR reference->>'primaryClass'=value->>'primaryClass')
        AND (value->>'baseSceneId' IS NULL OR scene_id=value->>'baseSceneId')
        AND (value->>'search' IS NULL OR position(lower(value->>'search') IN lower(reference->>'name'))>0)
    ), page AS (SELECT * FROM selected ORDER BY reference->>'modelCode',reference->>'primaryClass',
        (reference->>'order')::integer,scene_id LIMIT page_limit OFFSET page_offset)
    SELECT jsonb_build_object('revision',n,'items',COALESCE((SELECT jsonb_agg(reference ORDER BY reference->>'modelCode',
        reference->>'primaryClass',(reference->>'order')::integer,scene_id) FROM page),'[]'::jsonb),
      'total',(SELECT count(*) FROM selected)) INTO result;
    RETURN result;
  ELSIF action='list' THEN
    IF jsonb_typeof(value) IS DISTINCT FROM 'object'
      OR EXISTS(SELECT 1 FROM jsonb_object_keys(value) key WHERE key NOT IN
        ('admin','modelCode','primaryClass','baseSceneId','ownership','status','ownerUserId','search','limit','offset'))
      OR (value ? 'admin' AND jsonb_typeof(value->'admin')<>'boolean')
      OR EXISTS(SELECT 1 FROM jsonb_each(value) e WHERE e.key IN
        ('modelCode','primaryClass','baseSceneId','ownership','status','ownerUserId','search') AND jsonb_typeof(e.value) NOT IN ('string','null'))
      OR (value ? 'limit' AND (jsonb_typeof(value->'limit')<>'number' OR value->>'limit' !~ '^[0-9]+$'))
      OR (value ? 'offset' AND (jsonb_typeof(value->'offset')<>'number' OR value->>'offset' !~ '^[0-9]+$'))
    THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    page_limit:=COALESCE((value->>'limit')::integer,50); page_offset:=COALESCE((value->>'offset')::bigint,0);
    wanted_admin:=COALESCE((value->>'admin')::boolean,false);
    IF page_limit NOT BETWEEN 1 AND 200 OR page_offset<0 OR length(value->>'search')>500 OR length(value->>'baseSceneId')>160
      OR (value->>'modelCode' IS NOT NULL AND value->>'modelCode' NOT IN ('PV','WIND','STORAGE','CHARGING','DIESEL'))
      OR (value->>'primaryClass' IS NOT NULL AND value->>'primaryClass' NOT IN ('户用','工商业','集中式'))
      OR (value->>'ownership' IS NOT NULL AND value->>'ownership' NOT IN ('PLATFORM','PERSONAL','TEAM'))
      OR (value->>'status' IS NOT NULL AND value->>'status' NOT IN ('DRAFT','PUBLISHED','STOPPED'))
    THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    WITH filtered AS MATERIALIZED (
      SELECT configuration_id,CASE WHEN wanted_admin THEN draft_record ELSE current_record END AS record,
        -- Stop advances CAS revisions for both records; unpublished content remains independent.
        CASE WHEN current_record IS NULL OR (draft_record-'revision'-'status') IS DISTINCT FROM (current_record-'revision'-'status')
          THEN 'DRAFT' ELSE current_record->>'status' END AS status
      FROM public.product_scene_configuration_state
      WHERE (wanted_admin OR current_record->>'status'='PUBLISHED')
    ), selected AS MATERIALIZED (
      SELECT * FROM filtered WHERE (value->>'modelCode' IS NULL OR record->'reference'->>'modelCode'=value->>'modelCode')
        AND (value->>'primaryClass' IS NULL OR record->'reference'->>'primaryClass'=value->>'primaryClass')
        AND (value->>'baseSceneId' IS NULL OR record->>'baseSceneId'=value->>'baseSceneId')
        AND (value->>'ownership' IS NULL OR value->>'ownership'='PLATFORM') AND value->>'ownerUserId' IS NULL
        AND (value->>'status' IS NULL OR (CASE WHEN wanted_admin THEN status ELSE record->>'status' END)=value->>'status')
        AND (value->>'search' IS NULL OR position(lower(value->>'search') IN lower(record->'reference'->>'name'))>0)
    ), page AS (SELECT * FROM selected ORDER BY configuration_id LIMIT page_limit OFFSET page_offset)
    SELECT jsonb_build_object('items',COALESCE((SELECT jsonb_agg(
      CASE WHEN wanted_admin THEN jsonb_set(record,'{status}',to_jsonb(status)) ELSE record END ORDER BY configuration_id) FROM page),'[]'::jsonb),
      'total',(SELECT count(*) FROM selected)) INTO result;
    RETURN result;
  ELSIF action='changes' THEN
    IF jsonb_typeof(value) IS DISTINCT FROM 'object'
      OR EXISTS(SELECT 1 FROM jsonb_object_keys(value) key WHERE key NOT IN ('afterRevision','limit','throughRevision'))
      OR jsonb_typeof(value->'afterRevision') IS DISTINCT FROM 'number' OR value->>'afterRevision' !~ '^[0-9]+$'
      OR (value ? 'limit' AND (jsonb_typeof(value->'limit')<>'number' OR value->>'limit' !~ '^[0-9]+$'))
      OR (value ? 'throughRevision' AND value->'throughRevision'<>'null'::jsonb AND
        (jsonb_typeof(value->'throughRevision')<>'number' OR value->>'throughRevision' !~ '^[0-9]+$'))
    THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    after_revision:=(value->>'afterRevision')::bigint;
    page_limit:=COALESCE((value->>'limit')::integer,200);
    IF page_limit NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('product-scene-associations',0));
    SELECT revision INTO n FROM public.product_scene_clock;
    IF after_revision>n OR (value->>'throughRevision' IS NOT NULL AND (value->>'throughRevision')::bigint<>n)
      THEN RAISE EXCEPTION 'PRODUCT_REVISION_CONFLICT'; END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('configurationId',c.configuration_id,'revision',c.revision,
        'current',state.current_record) ORDER BY c.revision),'[]'::jsonb),COALESCE(max(c.revision),after_revision)
      INTO result,next_revision FROM (
        SELECT * FROM public.product_scene_configuration_change WHERE revision>after_revision ORDER BY revision LIMIT page_limit
      ) c LEFT JOIN public.product_scene_configuration_state state USING(configuration_id);
    SELECT EXISTS(SELECT 1 FROM public.product_scene_configuration_change WHERE revision>next_revision) INTO has_more;
    RETURN jsonb_build_object('revision',n,'items',result,'hasMore',has_more,'nextRevision',CASE WHEN has_more THEN next_revision ELSE n END);
  ELSIF action IN ('draft','current') THEN
    SELECT CASE WHEN action='draft' THEN jsonb_set(draft_record,'{status}',to_jsonb(
      CASE WHEN current_record IS NULL OR (draft_record-'revision'-'status') IS DISTINCT FROM (current_record-'revision'-'status')
        THEN 'DRAFT' ELSE current_record->>'status' END)) ELSE current_record END INTO result
      FROM public.product_scene_configuration_state WHERE configuration_id=identity::uuid;
    RETURN result;
  END IF;
  IF action NOT IN ('save','publish','stop','delete-preview','delete') THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('product-scene-associations',0));
  SELECT * INTO s FROM public.product_scene_configuration_state WHERE configuration_id=identity::uuid FOR UPDATE;
  IF action='save' THEN
    PERFORM public.product_scene_configuration_validate(value);
    IF value->>'configurationId' IS DISTINCT FROM identity OR value->>'status' IS DISTINCT FROM 'DRAFT'
      THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    IF (s.configuration_id IS NULL AND expected_revision IS NOT NULL) OR
      (s.configuration_id IS NOT NULL AND s.revision IS DISTINCT FROM expected_revision) OR
      (value->>'revision')::bigint<>COALESCE(s.revision,0)+1 THEN RAISE EXCEPTION 'PRODUCT_REVISION_CONFLICT'; END IF;
    INSERT INTO public.product_scene_configuration_state VALUES(identity::uuid,value->>'baseSceneId',(value->>'revision')::bigint,value,NULL)
      ON CONFLICT(configuration_id) DO UPDATE SET base_scene_id=EXCLUDED.base_scene_id,revision=EXCLUDED.revision,draft_record=value;
    RETURN value;
  END IF;
  IF s.configuration_id IS NULL THEN RAISE EXCEPTION 'SCENE_NOT_FOUND'; END IF;
  IF action IN ('delete-preview','delete') THEN
    proof:=jsonb_build_object('configurationId',identity,'revision',s.revision,'draft',s.draft_record,'current',s.current_record);
    result:=jsonb_build_object('configurationId',identity,'revision',s.revision,'previewDigest',encode(sha256(convert_to(proof::text,'UTF8')),'hex'));
    IF action='delete-preview' THEN RETURN result; END IF;
    IF value->>'previewDigest' IS DISTINCT FROM result->>'previewDigest' THEN RAISE EXCEPTION 'PRODUCT_DELETE_PREVIEW_CHANGED'; END IF;
    DELETE FROM public.product_scene_configuration_state WHERE configuration_id=identity::uuid;
    result:=jsonb_build_object('configurationId',identity,'deleted',true);
  ELSIF action='publish' THEN
    IF s.revision IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'PRODUCT_REVISION_CONFLICT'; END IF;
    PERFORM public.product_scene_configuration_validate(s.draft_record);
    result:=jsonb_set(s.draft_record,'{status}','"PUBLISHED"'::jsonb);
    IF result=s.current_record THEN RETURN result; END IF;
    UPDATE public.product_scene_configuration_state SET current_record=result WHERE configuration_id=s.configuration_id;
  ELSE
    IF s.current_record IS NULL THEN RAISE EXCEPTION 'SCENE_NOT_FOUND'; END IF;
    IF (s.current_record->>'revision')::bigint IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'PRODUCT_REVISION_CONFLICT'; END IF;
    IF s.current_record->>'status'<>'PUBLISHED' THEN RAISE EXCEPTION 'PRODUCT_STOPPED'; END IF;
    result:=jsonb_set(jsonb_set(s.current_record,'{status}','"STOPPED"'::jsonb),'{revision}',to_jsonb(s.revision+1));
    UPDATE public.product_scene_configuration_state SET revision=revision+1,
      draft_record=jsonb_set(draft_record,'{revision}',to_jsonb(s.revision+1)),current_record=result WHERE configuration_id=s.configuration_id;
  END IF;
  UPDATE public.product_scene_clock SET revision=revision+1 RETURNING revision INTO n;
  INSERT INTO public.product_scene_configuration_change VALUES(identity::uuid,n)
    ON CONFLICT(configuration_id) DO UPDATE SET revision=EXCLUDED.revision;
  RETURN result;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID';
END $$;
ALTER FUNCTION public.product_scene_configuration_action(text,text,bigint,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_scene_configuration_action(text,text,bigint,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_scene_configuration_action(text,text,bigint,jsonb) TO yhcpower_runtime;

CREATE TABLE public.product_scene_private_state (
  owner_user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
  configuration_id uuid NOT NULL,
  revision bigint NOT NULL CHECK(revision>0),
  sync_revision bigint NOT NULL CHECK(sync_revision>0),
  draft jsonb,
  deleted boolean NOT NULL,
  PRIMARY KEY(owner_user_id,configuration_id),
  UNIQUE(owner_user_id,sync_revision),
  CHECK((deleted AND draft IS NULL) OR (NOT deleted AND jsonb_typeof(draft)='object'))
);
CREATE TABLE public.product_scene_private_clock (
  owner_user_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id),
  revision bigint NOT NULL CHECK(revision>=0)
);
ALTER TABLE public.product_scene_private_state OWNER TO yhcpower_app;
ALTER TABLE public.product_scene_private_clock OWNER TO yhcpower_app;
REVOKE ALL ON public.product_scene_private_state,public.product_scene_private_clock FROM PUBLIC,yhcpower_runtime;

CREATE FUNCTION public.product_scene_private_validate(owner uuid,draft jsonb,previous jsonb) RETURNS void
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

CREATE FUNCTION public.product_scene_private_action(action text,owner uuid,identity uuid,body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.product_scene_private_state%ROWTYPE; n bigint; expected bigint; rows jsonb; page_limit integer;
  after_revision bigint; next_revision bigint; has_more boolean;
BEGIN
  IF owner IS NULL OR NOT EXISTS(SELECT 1 FROM public.product_user_account WHERE user_id=owner AND status='ACTIVE')
    THEN RAISE EXCEPTION 'SCENE_PRIVATE_NOT_FOUND'; END IF;
  IF jsonb_typeof(body) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  IF action='get' THEN
    IF EXISTS(SELECT 1 FROM jsonb_object_keys(body) key WHERE key<>'includeDeleted')
      OR (body ? 'includeDeleted' AND jsonb_typeof(body->'includeDeleted')<>'boolean') THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    SELECT * INTO r FROM public.product_scene_private_state WHERE owner_user_id=owner AND configuration_id=identity
      AND (NOT deleted OR COALESCE((body->>'includeDeleted')::boolean,false));
    IF r.configuration_id IS NULL THEN RAISE EXCEPTION 'SCENE_PRIVATE_NOT_FOUND'; END IF;
  ELSIF action='changes' THEN
    IF EXISTS(SELECT 1 FROM jsonb_object_keys(body) key WHERE key NOT IN ('afterRevision','limit'))
      OR jsonb_typeof(body->'afterRevision') IS DISTINCT FROM 'number' OR body->>'afterRevision' !~ '^[0-9]+$'
      OR (body ? 'limit' AND (jsonb_typeof(body->'limit')<>'number' OR body->>'limit' !~ '^[0-9]+$')) THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    page_limit:=COALESCE((body->>'limit')::integer,50); after_revision:=(body->>'afterRevision')::bigint;
    IF page_limit NOT BETWEEN 1 AND 200 OR after_revision<0 THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('private-scene:'||owner::text,0));
    n:=COALESCE((SELECT revision FROM public.product_scene_private_clock WHERE owner_user_id=owner),0);
    IF after_revision>n THEN RAISE EXCEPTION 'SCENE_PRIVATE_REVISION_CONFLICT'; END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('ownerUserId',owner,'configurationId',configuration_id,'revision',revision,
      'syncRevision',sync_revision,'draft',draft,'deleted',deleted) ORDER BY sync_revision),'[]'::jsonb) INTO rows
      FROM (SELECT * FROM public.product_scene_private_state WHERE owner_user_id=owner AND sync_revision>after_revision ORDER BY sync_revision LIMIT page_limit) page;
    next_revision:=COALESCE((rows->-1->>'syncRevision')::bigint,n);
    has_more:=EXISTS(SELECT 1 FROM public.product_scene_private_state WHERE owner_user_id=owner AND sync_revision>next_revision);
    IF NOT has_more THEN next_revision:=n; END IF;
    RETURN jsonb_build_object('revision',n,'items',rows,'nextRevision',next_revision,'hasMore',has_more);
  ELSIF action IN ('save','delete') THEN
    IF identity IS NULL OR EXISTS(SELECT 1 FROM jsonb_object_keys(body) key WHERE key NOT IN ('expectedRevision','draft'))
      OR (action='delete' AND body ? 'draft')
      OR (body ? 'expectedRevision' AND jsonb_typeof(body->'expectedRevision') NOT IN ('number','null'))
      OR (body->>'expectedRevision' IS NOT NULL AND body->>'expectedRevision' !~ '^[1-9][0-9]*$') THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    -- Same ordering as platform-product changes, followed by this owner's private lock.
    PERFORM pg_advisory_xact_lock(hashtextextended('product-scene-associations',0));
    PERFORM pg_advisory_xact_lock(hashtextextended('private-scene:'||owner::text,0));
    SELECT * INTO r FROM public.product_scene_private_state WHERE owner_user_id=owner AND configuration_id=identity FOR UPDATE;
    expected:=(body->>'expectedRevision')::bigint;
    IF (r.configuration_id IS NULL AND expected IS NOT NULL) OR (r.configuration_id IS NOT NULL AND r.revision IS DISTINCT FROM expected)
      THEN RAISE EXCEPTION 'SCENE_PRIVATE_REVISION_CONFLICT'; END IF;
    IF action='delete' AND (r.configuration_id IS NULL OR r.deleted) THEN RAISE EXCEPTION 'SCENE_PRIVATE_NOT_FOUND'; END IF;
    IF action='save' THEN PERFORM public.product_scene_private_validate(owner,body->'draft',CASE WHEN NOT r.deleted THEN r.draft END); END IF;
    INSERT INTO public.product_scene_private_clock VALUES(owner,1) ON CONFLICT(owner_user_id)
      DO UPDATE SET revision=product_scene_private_clock.revision+1 RETURNING revision INTO n;
    INSERT INTO public.product_scene_private_state VALUES(owner,identity,COALESCE(r.revision,0)+1,n,CASE WHEN action='save' THEN body->'draft' END,action='delete')
      ON CONFLICT(owner_user_id,configuration_id) DO UPDATE SET revision=EXCLUDED.revision,sync_revision=EXCLUDED.sync_revision,draft=EXCLUDED.draft,deleted=EXCLUDED.deleted RETURNING * INTO r;
  ELSE RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  RETURN jsonb_build_object('ownerUserId',owner,'configurationId',r.configuration_id,'revision',r.revision,'syncRevision',r.sync_revision,'draft',r.draft,'deleted',r.deleted);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID';
END $$;
ALTER FUNCTION public.product_scene_private_action(text,uuid,uuid,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_scene_private_action(text,uuid,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_scene_private_action(text,uuid,uuid,jsonb) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000066_scene_configuration_private');
COMMIT;
