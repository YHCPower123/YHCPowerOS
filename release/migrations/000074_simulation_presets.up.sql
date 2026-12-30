BEGIN;

-- Two classified payloads; object/release/source identity remains catalog-owned.
CREATE TABLE public.simulation_preset_key (
 object_id uuid PRIMARY KEY REFERENCES public.catalog_object(object_id),
 country_code text NOT NULL CHECK(country_code ~ '^[A-Z]{2}$'),
 category_code text NOT NULL CHECK(category_code IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS')),
 preset_key text NOT NULL CHECK(length(preset_key) BETWEEN 1 AND 160 AND btrim(preset_key)<>''),
 revision bigint NOT NULL CHECK(revision BETWEEN 0 AND 9007199254740991),
 draft_release_id uuid REFERENCES public.catalog_release(release_id),
 current_release_id uuid REFERENCES public.catalog_release(release_id),
 stopped boolean NOT NULL DEFAULT false,
 UNIQUE(country_code,category_code,preset_key)
);
CREATE TABLE public.simulation_preset_value (
 release_id uuid PRIMARY KEY REFERENCES public.catalog_release(release_id),
 configuration jsonb NOT NULL CHECK(jsonb_typeof(configuration)='object'),
 contract_version text NOT NULL CHECK(contract_version='1.0.0'),
 content_sha256 text NOT NULL CHECK(content_sha256 ~ '^[a-f0-9]{64}$'),
 updated_by uuid NOT NULL
);
ALTER TABLE public.simulation_preset_key OWNER TO yhcpower_app;
ALTER TABLE public.simulation_preset_value OWNER TO yhcpower_app;
REVOKE ALL ON public.simulation_preset_key,public.simulation_preset_value FROM PUBLIC,yhcpower_runtime;

CREATE FUNCTION public.simulation_preset_canonical(v jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result text;
BEGIN
 IF jsonb_typeof(v)='object' THEN
  SELECT '{'||coalesce(string_agg(to_jsonb(e.key)::text||':'||public.simulation_preset_canonical(e.value),',' ORDER BY e.key COLLATE "C"),'')||'}'
    INTO result FROM jsonb_each(v) e;
 ELSIF jsonb_typeof(v)='array' THEN
  SELECT '['||coalesce(string_agg(public.simulation_preset_canonical(e.value),',' ORDER BY e.ordinality),'')||']'
    INTO result FROM jsonb_array_elements(v) WITH ORDINALITY e;
 ELSE result:=v::text; END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.simulation_preset_valid(v jsonb, complete boolean) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p jsonb; k text; number_value numeric; names text[]; numeric_fields text[]; required text[];
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'object'
  OR NOT v ?& ARRAY['category','countryCode','presetKey','name','projectTypes','contractVersion','methodVersion','sourceRefs','parameters']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(v) x WHERE x NOT IN ('category','countryCode','presetKey','name','projectTypes','contractVersion','methodVersion','sourceRefs','parameters'))
  OR jsonb_typeof(v->'category') IS DISTINCT FROM 'string'
  OR coalesce(v->>'category','') NOT IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS')
  OR v->>'contractVersion' IS DISTINCT FROM '1.0.0'
  OR coalesce(v->>'countryCode','') !~ '^[A-Z]{2}$'
  OR jsonb_typeof(v->'presetKey') IS DISTINCT FROM 'string' OR length(v->>'presetKey') NOT BETWEEN 1 AND 160 OR btrim(v->>'presetKey')=''
  OR jsonb_typeof(v->'name') IS DISTINCT FROM 'string' OR btrim(v->>'name')=''
  OR jsonb_typeof(v->'projectTypes') IS DISTINCT FROM 'array'
  OR jsonb_array_length(v->'projectTypes') NOT BETWEEN 1 AND 3
  OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(v->'projectTypes') x WHERE x NOT IN ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE'))
  OR (SELECT count(*) FROM jsonb_array_elements_text(v->'projectTypes'))<>(SELECT count(DISTINCT x) FROM jsonb_array_elements_text(v->'projectTypes') x)
  OR jsonb_typeof(v->'sourceRefs') IS DISTINCT FROM 'array' OR jsonb_typeof(v->'parameters') IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v->'sourceRefs') s WHERE
   jsonb_typeof(s) IS DISTINCT FROM 'object' OR NOT s ?& ARRAY['sourceId','sourceTypeCode','locator','version','sha256']
   OR coalesce(s->>'sourceId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR coalesce(s->>'sourceTypeCode','') !~ '^[A-Z][A-Z0-9_]{1,63}$'
   OR jsonb_typeof(s->'locator') IS DISTINCT FROM 'string' OR btrim(coalesce(s->>'locator',''))=''
   OR (s->>'version' IS NOT NULL AND (jsonb_typeof(s->'version')<>'string' OR btrim(s->>'version')=''))
   OR (s->>'sha256' IS NOT NULL AND s->>'sha256' !~ '^[a-f0-9]{64}$')
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(s) x WHERE x NOT IN ('sourceId','sourceTypeCode','locator','version','sha256'))
 ) THEN RETURN false; END IF;
 p:=v->'parameters';
 IF v->>'category'='CABLE_LOSS_PROFILE' THEN
  IF v->>'methodVersion' IS DISTINCT FROM 'CABLE_LOSS_REFERENCE_V1' THEN RETURN false; END IF;
  names:=ARRAY['currentKind','phase','connectionClass','operatingVoltageV','referenceInputKw','referenceCurrentMode','referenceCurrentA','powerFactor','material','sectionMm2','resistanceOhmPerKm','resistanceBasis','parallelCount','oneWayLengthM','productReferences'];
  numeric_fields:=ARRAY['operatingVoltageV','referenceInputKw','referenceCurrentA','powerFactor','sectionMm2','resistanceOhmPerKm','oneWayLengthM'];
  required:=ARRAY['currentKind','phase','operatingVoltageV','referenceInputKw','referenceCurrentMode','material','sectionMm2','resistanceOhmPerKm','resistanceBasis','parallelCount','oneWayLengthM','productReferences'];
  IF p->>'currentKind' NOT IN ('AC','DC') OR p->>'phase' NOT IN ('DC','SINGLE_PHASE','THREE_PHASE_BALANCED')
   OR p->>'connectionClass' NOT IN ('LOW_VOLTAGE','KV_10','KV_35_110')
   OR p->>'referenceCurrentMode' NOT IN ('POWER_DERIVED','DIRECT') THEN RETURN false; END IF;
  IF p->>'currentKind'='DC' AND (p->>'phase' IS NOT NULL AND p->>'phase'<>'DC' OR p->>'powerFactor' IS NOT NULL OR p->>'connectionClass' IS NOT NULL)
    OR p->>'currentKind'='AC' AND p->>'phase'='DC' THEN RETURN false; END IF;
  IF p->>'currentKind'='AC' THEN required:=required||ARRAY['connectionClass','powerFactor']; END IF;
  IF p->>'referenceCurrentMode'='DIRECT' THEN required:=required||ARRAY['referenceCurrentA']; END IF;
  IF p->>'parallelCount' IS NOT NULL AND (jsonb_typeof(p->'parallelCount')<>'number' OR p->>'parallelCount' !~ '^[1-9][0-9]*$') THEN RETURN false; END IF;
  FOREACH k IN ARRAY ARRAY['material','resistanceBasis'] LOOP
   IF p->>k IS NOT NULL AND (jsonb_typeof(p->k)<>'string' OR btrim(p->>k)='') THEN RETURN false; END IF;
  END LOOP;
  IF p->>'productReferences' IS NOT NULL THEN
   IF jsonb_typeof(p->'productReferences')<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements(p->'productReferences') r WHERE
      jsonb_typeof(r)<>'object' OR NOT r ?& ARRAY['productId','configurationVersion','parameters']
      OR jsonb_typeof(r->'productId') IS DISTINCT FROM 'string' OR jsonb_typeof(r->'configurationVersion') IS DISTINCT FROM 'string'
      OR btrim(coalesce(r->>'productId',''))='' OR btrim(coalesce(r->>'configurationVersion',''))=''
      OR jsonb_typeof(r->'parameters') IS DISTINCT FROM 'object'
      OR EXISTS(SELECT 1 FROM jsonb_each(r->'parameters') kv WHERE
       jsonb_typeof(kv.value) NOT IN ('string','number','null')
       OR jsonb_typeof(kv.value)='number' AND kv.value::text !~ '^-?[0-9]+$')
      OR EXISTS(SELECT 1 FROM jsonb_object_keys(r) x WHERE x NOT IN ('productId','configurationVersion','parameters')))
    THEN RETURN false; END IF;
   IF complete AND jsonb_array_length(p->'productReferences')=0 THEN RETURN false; END IF;
  END IF;
 ELSE
  IF v->>'methodVersion' IS DISTINCT FROM 'PV_FORMAL_FIRST_YEAR_V1' THEN RETURN false; END IF;
  names:=ARRAY['baselineEfficiencyRatio','baselineDcProfileReleaseId','baselineAcProfileReleaseId','baselineDcLossRatio','baselineAcLossRatio','includedCableSegments','installationType','tiltStrategy','tiltDeg','azimuthDeg','groundAlbedoRatio','referenceIrradianceKwPerM2','dcAcRatio','firstYearLidRatio','baselineIncludesFirstYearLid','inverterClippingRule'];
  numeric_fields:=ARRAY['baselineEfficiencyRatio','baselineDcLossRatio','baselineAcLossRatio','tiltDeg','groundAlbedoRatio','referenceIrradianceKwPerM2','dcAcRatio','firstYearLidRatio'];
  required:=ARRAY['baselineEfficiencyRatio','includedCableSegments','installationType','tiltStrategy','azimuthDeg','groundAlbedoRatio','referenceIrradianceKwPerM2','baselineIncludesFirstYearLid','inverterClippingRule'];
  IF p->>'tiltStrategy' IS NOT NULL AND p->>'tiltStrategy' NOT IN ('EXPLICIT','RESOURCE_REFERENCE') THEN RETURN false; END IF;
  IF p->>'tiltStrategy' IS DISTINCT FROM 'RESOURCE_REFERENCE' THEN required:=required||ARRAY['tiltDeg']; END IF;
  IF p->>'baselineIncludesFirstYearLid' IS NOT NULL AND jsonb_typeof(p->'baselineIncludesFirstYearLid')<>'boolean' THEN RETURN false; END IF;
  IF p->>'includedCableSegments' IS NOT NULL THEN
   IF jsonb_typeof(p->'includedCableSegments')<>'array'
    OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p->'includedCableSegments') x WHERE x NOT IN ('DC','AC'))
    OR (SELECT count(*) FROM jsonb_array_elements_text(p->'includedCableSegments'))<>(SELECT count(DISTINCT x) FROM jsonb_array_elements_text(p->'includedCableSegments') x)
    THEN RETURN false; END IF;
   IF (p->'includedCableSegments') ? 'DC' THEN required:=required||ARRAY['baselineDcProfileReleaseId','baselineDcLossRatio']; END IF;
   IF (p->'includedCableSegments') ? 'AC' THEN required:=required||ARRAY['baselineAcProfileReleaseId','baselineAcLossRatio']; END IF;
  END IF;
  FOREACH k IN ARRAY ARRAY['baselineDcProfileReleaseId','baselineAcProfileReleaseId'] LOOP
   IF p->>k IS NOT NULL AND p->>k !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
  END LOOP;
  IF p->>'azimuthDeg' IS NOT NULL AND (jsonb_typeof(p->'azimuthDeg')<>'string' OR p->>'azimuthDeg' !~ '^-?(0|[1-9][0-9]{0,29})(\.[0-9]{1,12})?$' OR (p->>'azimuthDeg')::numeric NOT BETWEEN -180 AND 180) THEN RETURN false; END IF;
  FOREACH k IN ARRAY ARRAY['installationType','tiltStrategy'] LOOP
   IF p->>k IS NOT NULL AND (jsonb_typeof(p->k)<>'string' OR btrim(p->>k)='') THEN RETURN false; END IF;
  END LOOP;
  IF p->>'inverterClippingRule' IS NOT NULL AND p->>'inverterClippingRule'<>'PRODUCT_LIMIT' THEN RETURN false; END IF;
 END IF;
 -- The internal SQL port receives the API workflow's normalized closed body.
 -- Presence of an optional null slot is transport shape, not a required value;
 -- the public workflow still accepts omitted optional values and emits null.
 IF NOT p ?& names OR EXISTS(SELECT 1 FROM jsonb_object_keys(p) x WHERE NOT x=ANY(names)) THEN RETURN false; END IF;
 FOREACH k IN ARRAY numeric_fields LOOP
  IF p->>k IS NOT NULL THEN
   IF jsonb_typeof(p->k)<>'string' OR p->>k !~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,12})?$' THEN RETURN false; END IF;
  -- Four decimal places in percent; dividing by 100 is an exact transport conversion, not a new precision policy.
  IF k IN ('baselineDcLossRatio','baselineAcLossRatio') AND p->>k !~ '^0(\.[0-9]{1,6})?$' THEN RETURN false; END IF;
   number_value:=(p->>k)::numeric;
   IF k IN ('operatingVoltageV','sectionMm2','baselineEfficiencyRatio','referenceIrradianceKwPerM2','dcAcRatio') AND number_value<=0
    OR k='powerFactor' AND (number_value<=0 OR number_value>1)
    OR k IN ('baselineEfficiencyRatio','groundAlbedoRatio','firstYearLidRatio') AND number_value>1
    OR k IN ('baselineDcLossRatio','baselineAcLossRatio') AND number_value>=1
    OR k='tiltDeg' AND number_value>180 THEN RETURN false; END IF;
  END IF;
 END LOOP;
 IF p->>'currentKind'='AC' AND p->>'operatingVoltageV' IS NOT NULL AND p->>'connectionClass' IS NOT NULL THEN
  number_value:=(p->>'operatingVoltageV')::numeric;
  IF p->>'connectionClass'='LOW_VOLTAGE' AND NOT number_value BETWEEN 0.000000000001 AND 999.999999999999
   OR p->>'connectionClass'='KV_10' AND number_value<>10000
   OR p->>'connectionClass'='KV_35_110' AND NOT number_value BETWEEN 35000 AND 110000 THEN RETURN false; END IF;
 END IF;
 IF complete AND (jsonb_array_length(v->'sourceRefs')=0 OR EXISTS(SELECT 1 FROM unnest(required) x WHERE p->>x IS NULL)) THEN RETURN false; END IF;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;

CREATE FUNCTION public.simulation_preset_record(id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('objectId',k.object_id,'releaseId',r.release_id,'version',r.version,
  'countryCode',k.country_code,'category',k.category_code,'presetKey',k.preset_key,'status',r.status,
  'configuration',v.configuration,'contentSha256',v.content_sha256,'updatedBy',v.updated_by)
  ||CASE WHEN r.published_by IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('publishedBy',r.published_by) END
 FROM public.simulation_preset_value v JOIN public.catalog_release r USING(release_id)
 JOIN public.simulation_preset_key k ON k.object_id=r.object_id WHERE r.release_id=id
$$;
CREATE FUNCTION public.simulation_preset_state(c text,category text,key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('countryCode',country_code,'category',category_code,'presetKey',preset_key,
  'objectId',object_id,'revision',revision,'status',CASE WHEN stopped THEN 'STOPPED' WHEN current_release_id IS NOT NULL THEN 'PUBLISHED' ELSE 'DRAFT' END,
  'draft',public.simulation_preset_record(draft_release_id),'current',public.simulation_preset_record(current_release_id))
 FROM public.simulation_preset_key WHERE country_code=c AND category_code=category AND preset_key=key
$$;
CREATE FUNCTION public.simulation_preset_states(c text,category text) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.simulation_preset_state(country_code,category_code,preset_key) FROM public.simulation_preset_key
 WHERE country_code=c AND category_code=category ORDER BY preset_key
$$;
CREATE FUNCTION public.simulation_preset_history(c text,category text,id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.simulation_preset_record(id) FROM public.catalog_release r
 JOIN public.simulation_preset_key k USING(object_id)
 WHERE r.release_id=id AND k.country_code=c AND k.category_code=category AND r.status IN ('PUBLISHED','INACTIVE')
$$;

CREATE FUNCTION public.simulation_preset_owned_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE id uuid; category text;
BEGIN
 IF TG_TABLE_NAME='catalog_object' THEN category:=COALESCE(NEW.category_code,OLD.category_code);
 ELSIF TG_TABLE_NAME='catalog_release' THEN
  SELECT category_code INTO category FROM public.catalog_object WHERE object_id=COALESCE(NEW.object_id,OLD.object_id);
 ELSE
  SELECT o.category_code INTO category FROM public.catalog_release r JOIN public.catalog_object o USING(object_id)
   WHERE r.release_id=COALESCE(NEW.release_id,OLD.release_id);
 END IF;
 IF category IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS') AND current_user<>'yhcpower_app' THEN
  RAISE EXCEPTION 'SIMULATION_PRESET_OWNER_REQUIRED';
 END IF;
 RETURN COALESCE(NEW,OLD);
END $$;
CREATE TRIGGER simulation_preset_object_owner BEFORE INSERT OR UPDATE OR DELETE ON public.catalog_object FOR EACH ROW EXECUTE FUNCTION public.simulation_preset_owned_guard();
CREATE TRIGGER simulation_preset_release_owner BEFORE INSERT OR UPDATE OR DELETE ON public.catalog_release FOR EACH ROW EXECUTE FUNCTION public.simulation_preset_owned_guard();
CREATE TRIGGER simulation_preset_source_owner BEFORE INSERT OR UPDATE OR DELETE ON public.catalog_release_source FOR EACH ROW EXECUTE FUNCTION public.simulation_preset_owned_guard();

CREATE FUNCTION public.simulation_preset_value_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE parent_status text;
BEGIN
 SELECT status INTO parent_status FROM public.catalog_release WHERE release_id=COALESCE(OLD.release_id,NEW.release_id);
 IF parent_status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'PUBLISHED_RELEASE_IMMUTABLE'; END IF;
 IF TG_OP<>'DELETE' AND (NOT public.simulation_preset_valid(NEW.configuration,false)
  OR NEW.content_sha256<>encode(sha256(convert_to(public.simulation_preset_canonical(NEW.configuration),'UTF8')),'hex')) THEN
  RAISE EXCEPTION 'SIMULATION_PRESET_INPUT_INVALID'; END IF;
 RETURN COALESCE(NEW,OLD);
END $$;
CREATE TRIGGER simulation_preset_value_guard BEFORE INSERT OR UPDATE OR DELETE ON public.simulation_preset_value FOR EACH ROW EXECUTE FUNCTION public.simulation_preset_value_guard();

CREATE FUNCTION public.simulation_preset_write(action text,c text,category text,key text,expected bigint,configuration jsonb,actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE state public.simulation_preset_key; id uuid; version integer; s jsonb; segment text; pv_configuration jsonb;
BEGIN
 IF c !~ '^[A-Z]{2}$' OR category NOT IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS')
  OR key IS NULL OR btrim(key)='' OR length(key)>160 OR expected IS NULL OR expected<0 OR expected>=9007199254740991 OR actor IS NULL
  THEN RAISE EXCEPTION 'SIMULATION_PRESET_INPUT_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('simulation-preset:'||c||':'||category||':'||key,0));
 SELECT * INTO state FROM public.simulation_preset_key WHERE country_code=c AND category_code=category AND preset_key=key FOR UPDATE;
 IF coalesce(state.revision,0)<>expected THEN RAISE EXCEPTION 'SIMULATION_PRESET_REVISION_CONFLICT'; END IF;
 IF action='save' THEN
  IF NOT public.simulation_preset_valid(configuration,false) OR configuration->>'countryCode'<>c
   OR configuration->>'category'<>category OR configuration->>'presetKey'<>key THEN RAISE EXCEPTION 'SIMULATION_PRESET_INPUT_INVALID'; END IF;
  IF state.object_id IS NULL THEN
   state.object_id:=gen_random_uuid();
   INSERT INTO public.catalog_object(object_id,category_code,scope_type,owner_oem_id,created_at,created_by)
    VALUES(state.object_id,category,'GLOBAL',NULL,transaction_timestamp(),actor);
   INSERT INTO public.simulation_preset_key(object_id,country_code,category_code,preset_key,revision) VALUES(state.object_id,c,category,key,0);
  END IF;
  id:=state.draft_release_id;
  IF id IS NULL THEN
   id:=gen_random_uuid();
   SELECT coalesce(max(r.version),0)+1 INTO version FROM public.catalog_release r WHERE r.object_id=state.object_id;
   INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,published_at,published_by,schema_version)
    VALUES(id,state.object_id,version,'DRAFT',transaction_timestamp(),NULL,transaction_timestamp(),actor,NULL,NULL,'1.0.0');
  END IF;
  INSERT INTO public.simulation_preset_value(release_id,configuration,contract_version,content_sha256,updated_by)
   VALUES(id,configuration,'1.0.0',encode(sha256(convert_to(public.simulation_preset_canonical(configuration),'UTF8')),'hex'),actor)
   ON CONFLICT(release_id) DO UPDATE SET configuration=excluded.configuration,content_sha256=excluded.content_sha256,updated_by=excluded.updated_by;
  DELETE FROM public.catalog_release_source WHERE release_id=id;
  FOR s IN SELECT value FROM jsonb_array_elements(configuration->'sourceRefs') LOOP
   INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator,source_version,sha256)
    VALUES((s->>'sourceId')::uuid,id,s->>'sourceTypeCode',s->>'locator',s->>'version',s->>'sha256');
  END LOOP;
  UPDATE public.simulation_preset_key SET draft_release_id=id,revision=expected+1 WHERE object_id=state.object_id;
 ELSIF action='publish' THEN
  IF state.draft_release_id IS NULL THEN RAISE EXCEPTION 'SIMULATION_PRESET_DRAFT_MISSING'; END IF;
  SELECT v.configuration INTO configuration FROM public.simulation_preset_value v WHERE v.release_id=state.draft_release_id;
  IF category='PV_FORMAL_DEFAULTS' AND configuration#>>'{parameters,baselineIncludesFirstYearLid}'='false' THEN
   RAISE EXCEPTION 'SIMULATION_PRESET_LID_POLICY_MISMATCH';
  END IF;
  IF NOT public.simulation_preset_valid(configuration,true) THEN RAISE EXCEPTION 'SIMULATION_PRESET_INCOMPLETE'; END IF;
  IF category='PV_FORMAL_DEFAULTS' THEN
   pv_configuration:=configuration;
   FOR segment IN SELECT jsonb_array_elements_text(pv_configuration#>'{parameters,includedCableSegments}') LOOP
    -- Lock the exact referenced release while publishing. No parameter selection or numerical model executes here.
    PERFORM 1 FROM public.catalog_release r JOIN public.simulation_preset_key k USING(object_id)
     JOIN public.simulation_preset_value v USING(release_id)
     WHERE r.release_id=(pv_configuration#>>ARRAY['parameters','baseline'||CASE WHEN segment='DC' THEN 'Dc' ELSE 'Ac' END||'ProfileReleaseId'])::uuid
      AND r.status='PUBLISHED' AND k.country_code=c AND k.category_code='CABLE_LOSS_PROFILE'
      AND v.configuration#>>'{parameters,currentKind}'=segment
      AND (v.configuration->'projectTypes') @> (pv_configuration->'projectTypes') FOR SHARE OF r;
    IF NOT FOUND THEN RAISE EXCEPTION 'SIMULATION_PRESET_BASELINE_REFERENCE_INVALID'; END IF;
   END LOOP;
  END IF;
  IF state.current_release_id IS NOT NULL THEN UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=state.current_release_id AND status='PUBLISHED'; END IF;
  UPDATE public.catalog_release SET status='PUBLISHED',published_at=transaction_timestamp(),published_by=actor WHERE release_id=state.draft_release_id;
  UPDATE public.simulation_preset_key SET current_release_id=state.draft_release_id,draft_release_id=NULL,stopped=false,revision=expected+1 WHERE object_id=state.object_id;
 ELSIF action='stop' THEN
  IF state.current_release_id IS NULL OR state.stopped THEN RAISE EXCEPTION 'SIMULATION_PRESET_NOT_PUBLISHED'; END IF;
  UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=state.current_release_id;
  UPDATE public.simulation_preset_key SET stopped=true,revision=expected+1 WHERE object_id=state.object_id;
 ELSE RAISE EXCEPTION 'SIMULATION_PRESET_ACTION_INVALID'; END IF;
 RETURN public.simulation_preset_state(c,category,key);
END $$;

ALTER FUNCTION public.simulation_preset_canonical(jsonb) OWNER TO yhcpower_app;
ALTER FUNCTION public.simulation_preset_valid(jsonb,boolean) OWNER TO yhcpower_app;
ALTER FUNCTION public.simulation_preset_record(uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.simulation_preset_state(text,text,text) OWNER TO yhcpower_app;
ALTER FUNCTION public.simulation_preset_states(text,text) OWNER TO yhcpower_app;
ALTER FUNCTION public.simulation_preset_history(text,text,uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.simulation_preset_write(text,text,text,text,bigint,jsonb,uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.simulation_preset_owned_guard() OWNER TO yhcpower_app;
ALTER FUNCTION public.simulation_preset_value_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.simulation_preset_canonical(jsonb),public.simulation_preset_valid(jsonb,boolean),public.simulation_preset_record(uuid),public.simulation_preset_state(text,text,text),public.simulation_preset_states(text,text),public.simulation_preset_history(text,text,uuid),public.simulation_preset_write(text,text,text,text,bigint,jsonb,uuid),public.simulation_preset_owned_guard(),public.simulation_preset_value_guard() FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.simulation_preset_state(text,text,text),public.simulation_preset_states(text,text),public.simulation_preset_history(text,text,uuid),public.simulation_preset_write(text,text,text,text,bigint,jsonb,uuid) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000074_simulation_presets');
COMMIT;
