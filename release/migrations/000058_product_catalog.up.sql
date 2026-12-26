BEGIN;

-- One product maintenance owner; typed ProductDraft is validated by the product service.
-- Current is the exact published selection, not a fallback to the editable draft.
CREATE TABLE public.product_catalog_state (
  product_id text PRIMARY KEY CHECK (btrim(product_id) <> '' AND length(product_id) <= 160),
  revision bigint NOT NULL CHECK (revision > 0),
  category text NOT NULL CHECK (category IN ('PV_MODULE','PV_INVERTER','WIND','STORAGE','CHARGING','DIESEL','TRANSFORMER','MATERIAL')),
  brand text NOT NULL,
  name text NOT NULL,
  draft_record jsonb NOT NULL,
  current_record jsonb,
  current_category text,
  current_brand text,
  current_name text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX product_catalog_filter_idx ON public.product_catalog_state(current_category,current_brand,product_id)
  WHERE current_record->>'status' = 'PUBLISHED';
CREATE TABLE public.product_catalog_clock (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision bigint NOT NULL CHECK (revision >= 0)
);
INSERT INTO public.product_catalog_clock VALUES(true,0);
-- Delivery change metadata only: product bodies have one current copy in the owner table.
CREATE TABLE public.product_catalog_change (
  product_id text PRIMARY KEY,
  revision bigint NOT NULL UNIQUE,
  action text NOT NULL CHECK (action IN ('UPSERT','DELETE'))
);
ALTER TABLE public.product_catalog_state OWNER TO yhcpower_app;
ALTER TABLE public.product_catalog_clock OWNER TO yhcpower_app;
ALTER TABLE public.product_catalog_change OWNER TO yhcpower_app;
REVOKE ALL ON public.product_catalog_state,public.product_catalog_clock,public.product_catalog_change FROM PUBLIC,yhcpower_runtime;

CREATE FUNCTION public.product_catalog_valid_record(v jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog,public,pg_temp AS $$
DECLARE d jsonb; p jsonb; k text;
BEGIN
  IF jsonb_typeof(v) IS DISTINCT FROM 'object'
    OR NOT v ?& ARRAY['productId','revision','status','draft','configurationVersion','priceVersion','ownership','ownerUserId','updatedBy']
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(v) a WHERE a NOT IN ('productId','revision','status','draft','configurationVersion','priceVersion','ownership','ownerUserId','updatedBy'))
    OR v->>'ownership' IS DISTINCT FROM 'PLATFORM' OR v->'ownerUserId' IS DISTINCT FROM 'null'::jsonb
    OR v->>'status' IS DISTINCT FROM 'DRAFT' OR COALESCE(v->>'updatedBy','') = ''
    OR COALESCE(v->>'productId','') = '' OR COALESCE(v->>'revision','') !~ '^[1-9][0-9]*$'
    OR COALESCE(v->>'configurationVersion','') = '' OR COALESCE(v->>'priceVersion','') = '' THEN RETURN false; END IF;
  d := v->'draft'; p := d->'price';
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR COALESCE(btrim(d->>'name'),'') = ''
    OR d->>'category' NOT IN ('PV_MODULE','PV_INVERTER','WIND','STORAGE','CHARGING','DIESEL','TRANSFORMER','MATERIAL')
    OR d->>'category' IS NULL OR jsonb_typeof(d->'parameters') IS DISTINCT FROM 'object'
    OR d->'parameters'->>'kind' IS DISTINCT FROM d->>'category'
    OR jsonb_typeof(p) IS DISTINCT FROM 'object'
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(d) a WHERE a NOT IN ('name','category','subcategory','brand','model','description','dimensions','weight','parameters','price')) THEN RETURN false; END IF;
  FOREACH k IN ARRAY ARRAY['unitPrice','totalPrice','basisQuantity'] LOOP
    IF p ? k AND p->k <> 'null'::jsonb AND
      (jsonb_typeof(p->k) NOT IN ('string','number') OR length(p->>k)>80
       OR p->>k !~ '^[0-9]+([.][0-9]+)?([eE][+-]?[0-9]{1,4})?$'
       OR (p->>k)::numeric<0 OR (p->>k)::numeric>=1e30
       OR scale(trim_scale((p->>k)::numeric))>12
       OR length(regexp_replace(trunc((p->>k)::numeric)::text,'^0+',''))+scale(trim_scale((p->>k)::numeric))>30) THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
ALTER FUNCTION public.product_catalog_valid_record(jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_catalog_valid_record(jsonb) FROM PUBLIC,yhcpower_runtime;

CREATE FUNCTION public.product_catalog_read(mode text,identity text,filters jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public,pg_temp AS $$
DECLARE result jsonb; n bigint; max_revision bigint; page_size integer; page_offset integer; next_revision bigint; more boolean;
BEGIN
  IF mode = 'draft' THEN SELECT draft_record INTO result FROM public.product_catalog_state WHERE product_id=identity; RETURN result;
  ELSIF mode = 'current' THEN SELECT current_record INTO result FROM public.product_catalog_state WHERE product_id=identity; RETURN result;
  ELSIF mode = 'changes' THEN
    n := (filters->>'afterRevision')::bigint;
    IF n < 0 THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    SELECT revision INTO max_revision FROM public.product_catalog_clock;
    IF n > max_revision OR (filters->>'throughRevision' IS NOT NULL AND (filters->>'throughRevision')::bigint<>max_revision) THEN RAISE EXCEPTION 'PRODUCT_REVISION_CONFLICT'; END IF;
    page_size:=COALESCE((filters->>'limit')::integer,200);IF page_size NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('productId',c.product_id,'revision',c.revision,'action',c.action,'current',s.current_record) ORDER BY c.revision),'[]'::jsonb)
      INTO result FROM (SELECT * FROM public.product_catalog_change WHERE revision>n ORDER BY revision LIMIT page_size) c LEFT JOIN public.product_catalog_state s USING(product_id);
    SELECT COALESCE(max((t->>'revision')::bigint),n) INTO next_revision FROM jsonb_array_elements(result) t;
    SELECT EXISTS(SELECT 1 FROM public.product_catalog_change WHERE revision>next_revision) INTO more;
    RETURN jsonb_build_object('revision',max_revision,'items',result,'hasMore',more,'nextRevision',CASE WHEN more THEN next_revision ELSE max_revision END);
  ELSIF mode <> 'list' THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  page_size := COALESCE((filters->>'limit')::integer,50); page_offset := COALESCE((filters->>'offset')::integer,0);
  IF page_size NOT BETWEEN 1 AND 200 OR page_offset < 0 THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  SELECT count(*) INTO n FROM public.product_catalog_state s
    WHERE s.current_record->>'status'='PUBLISHED'
      AND (filters->>'category' IS NULL OR s.current_category=filters->>'category')
      AND (filters->>'brand' IS NULL OR s.current_brand=filters->>'brand')
      AND (filters->>'subcategory' IS NULL OR s.current_record->'draft'->>'subcategory'=filters->>'subcategory')
      AND (filters->>'search' IS NULL OR position(lower(filters->>'search') IN lower(s.current_name||' '||COALESCE(s.current_record->'draft'->>'model',''))) > 0);
  SELECT COALESCE(jsonb_agg(r.current_record ORDER BY r.product_id),'[]'::jsonb) INTO result FROM (
    SELECT s.product_id,s.current_record FROM public.product_catalog_state s
      WHERE s.current_record->>'status'='PUBLISHED'
        AND (filters->>'category' IS NULL OR s.current_category=filters->>'category')
        AND (filters->>'brand' IS NULL OR s.current_brand=filters->>'brand')
        AND (filters->>'subcategory' IS NULL OR s.current_record->'draft'->>'subcategory'=filters->>'subcategory')
        AND (filters->>'search' IS NULL OR position(lower(filters->>'search') IN lower(s.current_name||' '||COALESCE(s.current_record->'draft'->>'model',''))) > 0)
      ORDER BY s.product_id LIMIT page_size OFFSET page_offset
  ) r;
  RETURN jsonb_build_object('total',n,'items',result,'limit',page_size,'offset',page_offset);
END $$;
ALTER FUNCTION public.product_catalog_read(text,text,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_catalog_read(text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_catalog_read(text,text,jsonb) TO yhcpower_runtime;

CREATE FUNCTION public.product_catalog_write(action text,identity text,expected_revision bigint,value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public,pg_temp AS $$
DECLARE s public.product_catalog_state%ROWTYPE; result jsonb; catalog_revision bigint;
BEGIN
  IF identity IS NULL OR btrim(identity) = '' OR length(identity)>160 OR action NOT IN ('save','publish','stop') THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  -- Exact ownership lock serializes competing first saves and all publication revisions.
  PERFORM pg_advisory_xact_lock(hashtextextended('product-scene-associations',0));
  PERFORM pg_advisory_xact_lock(hashtextextended('product-catalog:'||identity,0));
  SELECT * INTO s FROM public.product_catalog_state WHERE product_id=identity FOR UPDATE;
  IF action = 'save' THEN
    IF NOT public.product_catalog_valid_record(value) OR value->>'productId' <> identity THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    IF (s.product_id IS NULL AND expected_revision IS NOT NULL) OR (s.product_id IS NOT NULL AND s.revision IS DISTINCT FROM expected_revision)
      OR (value->>'revision')::bigint <> COALESCE(s.revision,0)+1 THEN RAISE EXCEPTION 'PRODUCT_REVISION_CONFLICT'; END IF;
    INSERT INTO public.product_catalog_state(product_id,revision,category,brand,name,draft_record)
      VALUES(identity,(value->>'revision')::bigint,value->'draft'->>'category',COALESCE(value->'draft'->>'brand',''),value->'draft'->>'name',value)
      ON CONFLICT(product_id) DO UPDATE SET revision=EXCLUDED.revision,category=EXCLUDED.category,brand=EXCLUDED.brand,name=EXCLUDED.name,draft_record=value,updated_at=now();
    RETURN value;
  END IF;
  IF s.product_id IS NULL THEN RAISE EXCEPTION 'PRODUCT_NOT_FOUND'; END IF;
  IF action='publish' THEN
    IF s.revision IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'PRODUCT_REVISION_CONFLICT'; END IF;
    result := jsonb_set(s.draft_record,'{status}','"PUBLISHED"'::jsonb);
    IF s.current_record=result THEN RETURN result; END IF;
    UPDATE public.product_catalog_state SET current_record=result,current_category=category,current_brand=brand,current_name=name WHERE product_id=identity;
  ELSE
    IF s.current_record IS NULL THEN RAISE EXCEPTION 'PRODUCT_NOT_FOUND'; END IF;
    IF (s.current_record->>'revision')::bigint IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'PRODUCT_REVISION_CONFLICT'; END IF;
    IF s.current_record->>'status' <> 'PUBLISHED' THEN RAISE EXCEPTION 'PRODUCT_STOPPED'; END IF;
    result := jsonb_set(jsonb_set(s.current_record,'{status}','"STOPPED"'::jsonb),'{revision}',to_jsonb(s.revision+1));
    UPDATE public.product_catalog_state SET revision=revision+1,draft_record=jsonb_set(draft_record,'{revision}',to_jsonb(s.revision+1)),current_record=result,updated_at=now() WHERE product_id=identity;
  END IF;
  UPDATE public.product_catalog_clock SET revision=revision+1 RETURNING revision INTO catalog_revision;
  INSERT INTO public.product_catalog_change VALUES(identity,catalog_revision,'UPSERT')
    ON CONFLICT(product_id) DO UPDATE SET revision=EXCLUDED.revision,action=EXCLUDED.action;
  RETURN result;
END $$;
ALTER FUNCTION public.product_catalog_write(text,text,bigint,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_catalog_write(text,text,bigint,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_catalog_write(text,text,bigint,jsonb) TO yhcpower_runtime;
CREATE TABLE public.product_catalog_source_evidence (
  product_id text PRIMARY KEY REFERENCES public.product_catalog_state(product_id) ON DELETE CASCADE,
  evidence jsonb NOT NULL CHECK(jsonb_typeof(evidence)='object')
);
CREATE TABLE public.product_scene_reference (
  scene_id text PRIMARY KEY CHECK(btrim(scene_id)<>''),
  reference jsonb NOT NULL CHECK(jsonb_typeof(reference)='object')
);
CREATE TABLE public.product_scene_state (
  scene_id text PRIMARY KEY REFERENCES public.product_scene_reference(scene_id),
  revision bigint NOT NULL CHECK(revision>0),
  draft_record jsonb NOT NULL,
  current_record jsonb
);
CREATE TABLE public.product_scene_clock (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), revision bigint NOT NULL CHECK(revision>=0)
);
INSERT INTO public.product_scene_clock VALUES(true,0);
CREATE TABLE public.product_scene_change (
  scene_id text PRIMARY KEY, revision bigint NOT NULL UNIQUE
);
ALTER TABLE public.product_catalog_source_evidence OWNER TO yhcpower_app;
ALTER TABLE public.product_scene_reference OWNER TO yhcpower_app;
ALTER TABLE public.product_scene_state OWNER TO yhcpower_app;
ALTER TABLE public.product_scene_clock OWNER TO yhcpower_app;
ALTER TABLE public.product_scene_change OWNER TO yhcpower_app;
REVOKE ALL ON public.product_catalog_source_evidence,public.product_scene_reference,public.product_scene_state,public.product_scene_clock,public.product_scene_change FROM PUBLIC,yhcpower_runtime;

CREATE FUNCTION public.product_catalog_source(identity text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT evidence FROM public.product_catalog_source_evidence WHERE product_id=identity
$$;
ALTER FUNCTION public.product_catalog_source(text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_catalog_source(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_catalog_source(text) TO yhcpower_runtime;

CREATE FUNCTION public.product_scene_read(mode text,identity text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb; head bigint;
BEGIN
  IF mode='reference' THEN SELECT reference INTO result FROM public.product_scene_reference WHERE scene_id=identity;
  ELSIF mode='draft' THEN SELECT draft_record INTO result FROM public.product_scene_state WHERE scene_id=identity;
  ELSIF mode='current' THEN SELECT current_record INTO result FROM public.product_scene_state WHERE scene_id=identity;
  ELSIF mode='list' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('reference',r.reference,'draft',s.draft_record,'current',s.current_record) ORDER BY r.scene_id),'[]'::jsonb)
      INTO result FROM public.product_scene_reference r LEFT JOIN public.product_scene_state s USING(scene_id);
  ELSIF mode='changes' THEN
    SELECT revision INTO head FROM public.product_scene_clock;
    IF identity::bigint<0 OR identity::bigint>head THEN RAISE EXCEPTION 'PRODUCT_REVISION_CONFLICT'; END IF;
    SELECT jsonb_build_object('revision',head,'items',COALESCE(jsonb_agg(jsonb_build_object('sceneId',c.scene_id,'revision',c.revision,'current',s.current_record) ORDER BY c.revision),'[]'::jsonb))
      INTO result FROM public.product_scene_change c JOIN public.product_scene_state s USING(scene_id) WHERE c.revision>identity::bigint;
  ELSE RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  RETURN result;
END $$;
ALTER FUNCTION public.product_scene_read(text,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_scene_read(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_scene_read(text,text) TO yhcpower_runtime;

CREATE FUNCTION public.product_scene_write(action text,identity text,expected_revision bigint,value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.product_scene_state%ROWTYPE; ref jsonb; a jsonb; result jsonb; role text; ids jsonb; pid text; n bigint;
BEGIN
  -- Lock ordering matches product deletion: scene/catalog mutations share this transaction lock.
  PERFORM pg_advisory_xact_lock(hashtextextended('product-scene-associations',0));
  SELECT reference INTO ref FROM public.product_scene_reference WHERE scene_id=identity;
  IF ref IS NULL THEN RAISE EXCEPTION 'SCENE_NOT_FOUND'; END IF;
  SELECT * INTO s FROM public.product_scene_state WHERE scene_id=identity FOR UPDATE;
  IF action='save' THEN
    a := value->'association';
    IF jsonb_typeof(value) IS DISTINCT FROM 'object' OR value->>'sceneId' IS DISTINCT FROM identity
      OR value->>'status' IS DISTINCT FROM 'DRAFT' OR COALESCE(value->>'updatedBy','')='' OR COALESCE(value->>'ruleVersion','')=''
      OR a->>'sceneId' IS DISTINCT FROM identity OR a->>'name' IS DISTINCT FROM ref->>'name'
      OR a->>'modelCode' IS DISTINCT FROM ref->>'modelCode' OR a->>'sourceVersion' IS DISTINCT FROM ref->>'sourceVersion'
      OR a->>'sourceSha256' IS DISTINCT FROM ref->>'sourceSha256' OR a->'pluginReleaseId' IS DISTINCT FROM 'null'::jsonb
      OR (ref ? 'primaryClass' AND a->'primaryClass' IS DISTINCT FROM ref->'primaryClass')
      OR (ref ? 'order' AND a->'order' IS DISTINCT FROM ref->'order')
      OR (ref ? 'conditions' AND a->'conditions' IS DISTINCT FROM ref->'conditions')
      OR (ref ? 'manualOnlyProductIds' AND a->'manualOnlyProductIds' IS DISTINCT FROM ref->'manualOnlyProductIds')
      OR jsonb_typeof(a->'roles') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    IF (s.scene_id IS NULL AND expected_revision IS NOT NULL) OR (s.scene_id IS NOT NULL AND s.revision IS DISTINCT FROM expected_revision)
      OR COALESCE(value->>'revision','') !~ '^[1-9][0-9]*$' OR (value->>'revision')::bigint<>COALESCE(s.revision,0)+1 THEN RAISE EXCEPTION 'PRODUCT_REVISION_CONFLICT'; END IF;
    result := value;
  ELSIF action='publish' THEN
    IF s.scene_id IS NULL THEN RAISE EXCEPTION 'SCENE_NOT_FOUND'; END IF;
    IF s.revision IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'PRODUCT_REVISION_CONFLICT'; END IF;
    a := s.draft_record->'association'; result := jsonb_set(s.draft_record,'{status}','"PUBLISHED"'::jsonb);
  ELSE RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  IF jsonb_typeof(a->'manualOnlyProductIds') IS DISTINCT FROM 'array'
    OR jsonb_array_length(a->'manualOnlyProductIds')>200
    OR (SELECT count(*)<>count(DISTINCT t) FROM jsonb_array_elements(a->'manualOnlyProductIds') t)
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(a->'manualOnlyProductIds') t WHERE jsonb_typeof(t)<>'string' OR length(t#>>'{}') NOT BETWEEN 1 AND 160)
    THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  FOR role,ids IN SELECT * FROM jsonb_each(a->'roles') LOOP
    IF role NOT IN ('PV_MODULE','PV_INVERTER','PV_INVERTER_1500_800','PV_INVERTER_1600_1000','STORAGE','WIND','CHARGING','DIESEL','TRANSFORMER','MATERIAL')
      OR jsonb_typeof(ids)<>'array' OR jsonb_array_length(ids)>200
      OR (SELECT count(*)<>count(DISTINCT t) FROM jsonb_array_elements(ids) t) THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    FOR pid IN SELECT jsonb_array_elements_text(ids) LOOP
      IF a->'manualOnlyProductIds' ? pid THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
      IF NOT EXISTS(SELECT 1 FROM public.product_catalog_state WHERE product_id=pid AND category=CASE WHEN role LIKE 'PV_INVERTER%' THEN 'PV_INVERTER' ELSE role END)
        THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    END LOOP;
  END LOOP;
  IF action='save' THEN
    INSERT INTO public.product_scene_state VALUES(identity,(value->>'revision')::bigint,value,NULL)
      ON CONFLICT(scene_id) DO UPDATE SET revision=EXCLUDED.revision,draft_record=value;
  ELSE
    UPDATE public.product_scene_state SET current_record=result WHERE scene_id=identity;
    UPDATE public.product_scene_clock SET revision=revision+1 RETURNING revision INTO n;
    INSERT INTO public.product_scene_change VALUES(identity,n) ON CONFLICT(scene_id) DO UPDATE SET revision=EXCLUDED.revision;
  END IF;
  RETURN result;
END $$;
ALTER FUNCTION public.product_scene_write(text,text,bigint,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_scene_write(text,text,bigint,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_scene_write(text,text,bigint,jsonb) TO yhcpower_runtime;

CREATE FUNCTION public.product_catalog_head() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT jsonb_build_object('productRevision',p.revision,'sceneRevision',s.revision)
    FROM public.product_catalog_clock p CROSS JOIN public.product_scene_clock s
$$;
ALTER FUNCTION public.product_catalog_head() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_catalog_head() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_catalog_head() TO yhcpower_runtime;

CREATE INDEX product_catalog_admin_filter_idx ON public.product_catalog_state(category,brand,product_id);
CREATE FUNCTION public.product_catalog_admin_read(filters jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb; n bigint; page_size integer; page_offset integer;
BEGIN
  page_size:=COALESCE((filters->>'limit')::integer,50); page_offset:=COALESCE((filters->>'offset')::integer,0);
  IF page_size NOT BETWEEN 1 AND 200 OR page_offset<0 THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  WITH rows AS (
    SELECT s.*,CASE WHEN current_record IS NULL OR revision>(current_record->>'revision')::bigint THEN 'DRAFT' ELSE current_record->>'status' END AS status
      FROM public.product_catalog_state s
      WHERE (filters->>'category' IS NULL OR category=filters->>'category')
        AND (filters->>'brand' IS NULL OR brand=filters->>'brand')
        AND (filters->>'search' IS NULL OR position(lower(filters->>'search') IN lower(name||' '||COALESCE(draft_record->'draft'->>'model',''))) > 0)
  ) SELECT count(*) INTO n FROM rows WHERE filters->>'status' IS NULL OR status=filters->>'status';
  WITH rows AS (
    SELECT s.*,CASE WHEN current_record IS NULL OR revision>(current_record->>'revision')::bigint THEN 'DRAFT' ELSE current_record->>'status' END AS status
      FROM public.product_catalog_state s
      WHERE (filters->>'category' IS NULL OR category=filters->>'category')
        AND (filters->>'brand' IS NULL OR brand=filters->>'brand')
        AND (filters->>'search' IS NULL OR position(lower(filters->>'search') IN lower(name||' '||COALESCE(draft_record->'draft'->>'model',''))) > 0)
  ), page AS (SELECT * FROM rows WHERE filters->>'status' IS NULL OR status=filters->>'status' ORDER BY product_id LIMIT page_size OFFSET page_offset)
  SELECT COALESCE(jsonb_agg(jsonb_set(draft_record,'{status}',to_jsonb(status)) || jsonb_build_object('currentStatus',current_record->>'status','currentRevision',(current_record->>'revision')::bigint) ORDER BY product_id),'[]'::jsonb) INTO result FROM page;
  RETURN jsonb_build_object('total',n,'items',result,'limit',page_size,'offset',page_offset);
END $$;
ALTER FUNCTION public.product_catalog_admin_read(jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_catalog_admin_read(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_catalog_admin_read(jsonb) TO yhcpower_runtime;

CREATE FUNCTION public.product_catalog_import(products jsonb,scenes jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE item jsonb; record jsonb; identity text; original_status text; scene jsonb;
BEGIN
  IF jsonb_typeof(products) IS DISTINCT FROM 'array' OR jsonb_typeof(scenes) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('product-scene-associations',0));
  -- Entire SQL function is one transaction: any bad member rolls back all heads/evidence/revisions.
  FOR item IN SELECT jsonb_array_elements(products) LOOP
    record:=item->'record'; identity:=record->>'productId'; original_status:=COALESCE(item->>'status','DRAFT');
    IF EXISTS(SELECT 1 FROM public.product_catalog_state WHERE product_id=identity) THEN RAISE EXCEPTION 'PRODUCT_IMPORT_CONFLICT'; END IF;
    IF original_status NOT IN ('DRAFT','PUBLISHED','STOPPED') OR jsonb_typeof(item->'source') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    PERFORM public.product_catalog_write('save',identity,NULL,record);
    INSERT INTO public.product_catalog_source_evidence VALUES(identity,item->'source');
    IF original_status IN ('PUBLISHED','STOPPED') THEN
      PERFORM public.product_catalog_write('publish',identity,1,NULL);
      IF original_status='STOPPED' THEN PERFORM public.product_catalog_write('stop',identity,1,NULL); END IF;
    END IF;
  END LOOP;
  FOR scene IN SELECT jsonb_array_elements(scenes) LOOP
    IF jsonb_typeof(scene) IS DISTINCT FROM 'object' OR COALESCE(scene->>'sceneId','')=''
      OR COALESCE(scene->>'sourceSha256','') !~ '^[0-9a-f]{64}$'
      OR COALESCE(scene->>'sourceVersion','')='' OR scene->'pluginReleaseId' IS DISTINCT FROM 'null'::jsonb
      OR scene->>'modelCode' NOT IN ('PV','WIND','STORAGE','CHARGING','DIESEL')
      OR COALESCE(scene->>'name','')='' THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    IF EXISTS(SELECT 1 FROM public.product_scene_reference WHERE scene_id=scene->>'sceneId') THEN RAISE EXCEPTION 'PRODUCT_IMPORT_CONFLICT'; END IF;
    INSERT INTO public.product_scene_reference VALUES(scene->>'sceneId',scene);
    IF scene ? 'initialRecord' THEN
      UPDATE public.product_scene_reference SET reference=scene-'initialRecord' WHERE scene_id=scene->>'sceneId';
      PERFORM public.product_scene_write('save',scene->>'sceneId',NULL,scene->'initialRecord');
      PERFORM public.product_scene_write('publish',scene->>'sceneId',1,NULL);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('products',jsonb_array_length(products),'scenes',jsonb_array_length(scenes));
END $$;
ALTER FUNCTION public.product_catalog_import(jsonb,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_catalog_import(jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_catalog_import(jsonb,jsonb) TO yhcpower_runtime;

CREATE FUNCTION public.product_catalog_delete_preview(identity text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.product_catalog_state%ROWTYPE; affected jsonb; proof jsonb;
BEGIN
  SELECT * INTO s FROM public.product_catalog_state WHERE product_id=identity;
  IF s.product_id IS NULL THEN RAISE EXCEPTION 'PRODUCT_NOT_FOUND'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('sceneId',scene_id,'revision',revision,'draft',draft_record,'current',current_record) ORDER BY scene_id),'[]'::jsonb)
    INTO affected FROM public.product_scene_state
    WHERE jsonb_path_exists(draft_record->'association'->'roles','$.*[*] ? (@ == $id)',jsonb_build_object('id',identity))
      OR jsonb_path_exists(current_record->'association'->'roles','$.*[*] ? (@ == $id)',jsonb_build_object('id',identity))
      OR draft_record->'association'->'manualOnlyProductIds' ? identity
      OR current_record->'association'->'manualOnlyProductIds' ? identity;
  proof:=jsonb_build_object('productId',identity,'revision',s.revision,'current',s.current_record,'affected',affected);
  RETURN jsonb_build_object('productId',identity,'revision',s.revision,
    'sceneIds',(SELECT COALESCE(jsonb_agg(t->>'sceneId'),'[]'::jsonb) FROM jsonb_array_elements(affected) t),
    'previewDigest',encode(sha256(convert_to(proof::text,'UTF8')),'hex'));
END $$;
ALTER FUNCTION public.product_catalog_delete_preview(text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_catalog_delete_preview(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_catalog_delete_preview(text) TO yhcpower_runtime;

CREATE FUNCTION public.product_scene_remove_reference(record jsonb,identity text,new_revision bigint) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE roles jsonb; manual jsonb;
BEGIN
  IF record IS NULL THEN RETURN NULL; END IF;
  SELECT jsonb_object_agg(key,(SELECT COALESCE(jsonb_agg(t ORDER BY ord),'[]'::jsonb) FROM jsonb_array_elements(value) WITH ORDINALITY a(t,ord) WHERE t<>to_jsonb(identity)))
    INTO roles FROM jsonb_each(record->'association'->'roles');
  SELECT COALESCE(jsonb_agg(t ORDER BY ord),'[]'::jsonb) INTO manual
    FROM jsonb_array_elements(COALESCE(record->'association'->'manualOnlyProductIds','[]'::jsonb)) WITH ORDINALITY a(t,ord) WHERE t<>to_jsonb(identity);
  RETURN jsonb_set(jsonb_set(jsonb_set(jsonb_set(record,'{association,roles}',COALESCE(roles,'{}'::jsonb)),'{association,manualOnlyProductIds}',manual),'{revision}',to_jsonb(new_revision)),
    '{ruleVersion}',to_jsonb(encode(sha256(convert_to(record->>'ruleVersion'||':'||identity||':'||new_revision::text,'UTF8')),'hex')));
END $$;
ALTER FUNCTION public.product_scene_remove_reference(jsonb,text,bigint) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_scene_remove_reference(jsonb,text,bigint) FROM PUBLIC,yhcpower_runtime;

CREATE FUNCTION public.product_catalog_delete(identity text,digest text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE preview jsonb; row public.product_scene_state%ROWTYPE; n bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('product-scene-associations',0));
  PERFORM pg_advisory_xact_lock(hashtextextended('product-catalog:'||identity,0));
  preview:=public.product_catalog_delete_preview(identity);
  IF preview->>'previewDigest' IS DISTINCT FROM digest THEN RAISE EXCEPTION 'PRODUCT_DELETE_PREVIEW_CHANGED'; END IF;
  FOR row IN SELECT * FROM public.product_scene_state WHERE scene_id IN (SELECT jsonb_array_elements_text(preview->'sceneIds')) FOR UPDATE LOOP
    UPDATE public.product_scene_state SET revision=revision+1,
      draft_record=public.product_scene_remove_reference(draft_record,identity,row.revision+1),
      current_record=public.product_scene_remove_reference(current_record,identity,row.revision+1) WHERE scene_id=row.scene_id;
    -- Original document lineage remains; the active reference no longer
    -- contains a physically deleted manual product as an available choice.
    UPDATE public.product_scene_reference SET reference=jsonb_set(reference,'{manualOnlyProductIds}',
      (SELECT COALESCE(jsonb_agg(t ORDER BY ord),'[]'::jsonb) FROM jsonb_array_elements(COALESCE(reference->'manualOnlyProductIds','[]'::jsonb)) WITH ORDINALITY a(t,ord) WHERE t<>to_jsonb(identity)))
      WHERE scene_id=row.scene_id AND reference ? 'manualOnlyProductIds';
    IF row.current_record IS NOT NULL THEN
      UPDATE public.product_scene_clock SET revision=revision+1 RETURNING revision INTO n;
      INSERT INTO public.product_scene_change VALUES(row.scene_id,n) ON CONFLICT(scene_id) DO UPDATE SET revision=EXCLUDED.revision;
    END IF;
  END LOOP;
  DELETE FROM public.product_catalog_state WHERE product_id=identity;
  UPDATE public.product_catalog_clock SET revision=revision+1 RETURNING revision INTO n;
  INSERT INTO public.product_catalog_change VALUES(identity,n,'DELETE') ON CONFLICT(product_id) DO UPDATE SET revision=EXCLUDED.revision,action=EXCLUDED.action;
  RETURN jsonb_build_object('productId',identity,'deleted',true);
END $$;
ALTER FUNCTION public.product_catalog_delete(text,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_catalog_delete(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_catalog_delete(text,text) TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES('000058_product_catalog');
COMMIT;
