BEGIN;
DO $$ BEGIN
 IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000089_coupled_simulation_profile' THEN
  RAISE EXCEPTION 'COUPLED_SUITE_REQUIRES089';
 END IF;
END $$;
ALTER TABLE public.simulation_preset_key ADD COLUMN removed_at timestamptz;
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT coupled_only_removal CHECK(removed_at IS NULL OR category_code='COUPLED_SIMULATION_PROFILE');
CREATE TABLE public.coupled_parameter_suite(
 release_id uuid PRIMARY KEY REFERENCES public.simulation_preset_value(release_id),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<=1048576),
 payload_sha256 text NOT NULL CHECK(payload_sha256 ~ '^[a-f0-9]{64}$'),
 updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.coupled_parameter_suite OWNER TO yhcpower_app;
REVOKE ALL ON public.coupled_parameter_suite FROM PUBLIC,yhcpower_runtime;

-- Preserve the original implementation and its admitted validators. The legacy
-- port must not write a managed key; only the whole-suite transaction can.
ALTER FUNCTION public.simulation_preset_write(text,text,text,text,bigint,jsonb,uuid) RENAME TO simulation_preset_write_v089;
REVOKE ALL ON FUNCTION public.simulation_preset_write_v089(text,text,text,text,bigint,jsonb,uuid) FROM PUBLIC,yhcpower_runtime;
CREATE FUNCTION public.simulation_preset_write(action text,c text,category text,key text,expected bigint,configuration jsonb,actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF category='COUPLED_SIMULATION_PROFILE' AND action='publish' THEN
  PERFORM pg_advisory_xact_lock(hashtext('coupled-parameter-suite-publication'));
  IF EXISTS(
   SELECT 1 FROM public.simulation_preset_key own
   JOIN public.simulation_preset_value candidate ON candidate.release_id=own.draft_release_id
   JOIN public.simulation_preset_key other ON other.country_code=c AND other.category_code=category AND other.preset_key<>key AND NOT other.stopped AND other.removed_at IS NULL
   JOIN public.simulation_preset_value active ON active.release_id=other.current_release_id
   JOIN public.coupled_parameter_suite suite ON suite.release_id=active.release_id
   WHERE own.country_code=c AND own.category_code=category AND own.preset_key=key
    AND (candidate.configuration->'projectTypes') ?| ARRAY(SELECT jsonb_array_elements_text(active.configuration->'projectTypes'))
  ) THEN RAISE EXCEPTION 'COUPLED_SUITE_CLASS_ALREADY_PUBLISHED'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.simulation_preset_key k WHERE k.country_code=c AND k.category_code=category AND k.preset_key=key AND
   (k.removed_at IS NOT NULL OR EXISTS(SELECT 1 FROM public.catalog_release r JOIN public.coupled_parameter_suite s USING(release_id) WHERE r.object_id=k.object_id)))
 THEN RAISE EXCEPTION 'COUPLED_SUITE_REQUIRED'; END IF;
 RETURN public.simulation_preset_write_v089(action,c,category,key,expected,configuration,actor);
END $$;
CREATE OR REPLACE FUNCTION public.simulation_preset_state(c text,category text,key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('countryCode',country_code,'category',category_code,'presetKey',preset_key,
  'objectId',object_id,'revision',revision,'status',CASE WHEN removed_at IS NOT NULL THEN 'REMOVED' WHEN stopped THEN 'STOPPED' WHEN current_release_id IS NOT NULL THEN 'PUBLISHED' ELSE 'DRAFT' END,
  'draft',public.simulation_preset_record(draft_release_id),'current',public.simulation_preset_record(current_release_id))
  ||CASE WHEN removed_at IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('removedAt',removed_at) END
 FROM public.simulation_preset_key WHERE country_code=c AND category_code=category AND preset_key=key
$$;

CREATE FUNCTION public.coupled_parameter_suite_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.catalog_release; k public.simulation_preset_key; conf jsonb; m text; b jsonb;
BEGIN
 SELECT * INTO r FROM public.catalog_release WHERE release_id=coalesce(OLD.release_id,NEW.release_id);
 IF r.status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'PUBLISHED_RELEASE_IMMUTABLE'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 SELECT * INTO k FROM public.simulation_preset_key WHERE object_id=r.object_id;
 SELECT configuration INTO conf FROM public.simulation_preset_value WHERE release_id=r.release_id;
 IF k.category_code IS DISTINCT FROM 'COUPLED_SIMULATION_PROFILE' OR k.removed_at IS NOT NULL OR
  NOT NEW.payload ?& ARRAY['contractVersion','countryCode','projectType','profileReference','models','commonFinance','sourceRefs'] OR
  EXISTS(SELECT 1 FROM jsonb_object_keys(NEW.payload) x WHERE x NOT IN ('contractVersion','countryCode','projectType','profileReference','models','commonFinance','sourceRefs')) OR
  NEW.payload->>'contractVersion' IS DISTINCT FROM '1.0.0' OR NEW.payload->>'countryCode' IS DISTINCT FROM k.country_code OR
  conf->'projectTypes' IS DISTINCT FROM jsonb_build_array(NEW.payload->>'projectType') OR
  NEW.payload->'sourceRefs' IS DISTINCT FROM conf->'sourceRefs' OR
  NEW.payload->'profileReference' IS DISTINCT FROM jsonb_build_object('objectId',r.object_id,'releaseId',r.release_id,'version',r.version,
    'contentSha256',(SELECT content_sha256 FROM public.simulation_preset_value WHERE release_id=r.release_id)) OR
  NEW.payload_sha256 IS DISTINCT FROM encode(sha256(convert_to(public.simulation_preset_canonical(NEW.payload),'UTF8')),'hex') OR
  jsonb_typeof(NEW.payload->'models') IS DISTINCT FROM 'object' OR
  NOT NEW.payload->'models' ?& ARRAY['WIND','PV','DIESEL','STORAGE','CHARGING'] OR
  (SELECT count(*) FROM jsonb_object_keys(NEW.payload->'models'))<>5 THEN RAISE EXCEPTION 'COUPLED_SUITE_PAYLOAD_INVALID'; END IF;
 FOREACH m IN ARRAY ARRAY['WIND','PV','DIESEL','STORAGE','CHARGING'] LOOP
  b:=NEW.payload#>ARRAY['models',m];
  IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR NOT b ?& ARRAY['availability','owner','source','changes'] OR
    b->>'availability' NOT IN ('AVAILABLE','MISSING') OR (SELECT count(*) FROM jsonb_object_keys(b))<>4 OR b#>>'{owner,modelCode}' IS DISTINCT FROM m OR
    b#>>'{source,modelCode}' IS DISTINCT FROM m OR b#>'{source,revision}' IS DISTINCT FROM b#>'{owner,revision}' OR
    b#>>'{owner,sha256}' IS DISTINCT FROM encode(sha256(convert_to(public.simulation_preset_canonical(b->'source'),'UTF8')),'hex') OR
    jsonb_typeof(b->'changes') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'COUPLED_SUITE_PAYLOAD_INVALID'; END IF;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER coupled_parameter_suite_guard BEFORE INSERT OR UPDATE OR DELETE ON public.coupled_parameter_suite FOR EACH ROW EXECUTE FUNCTION public.coupled_parameter_suite_guard();
CREATE FUNCTION public.coupled_parameter_suite_payload(id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT payload FROM public.coupled_parameter_suite WHERE release_id=id
$$;
CREATE FUNCTION public.coupled_parameter_suite_put(id uuid,v jsonb,actor uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 INSERT INTO public.coupled_parameter_suite(release_id,payload,payload_sha256,updated_by)
 VALUES(id,v,encode(sha256(convert_to(public.simulation_preset_canonical(v),'UTF8')),'hex'),actor)
 ON CONFLICT(release_id) DO UPDATE SET payload=excluded.payload,payload_sha256=excluded.payload_sha256,updated_by=excluded.updated_by,updated_at=now()
$$;
CREATE FUNCTION public.coupled_parameter_suite_profile_write(action text,c text,key text,expected bigint,configuration jsonb,actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE k public.simulation_preset_key; p jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('coupled-parameter-suite-publication'));
 SELECT * INTO k FROM public.simulation_preset_key WHERE country_code=c AND category_code='COUPLED_SIMULATION_PROFILE' AND preset_key=key FOR UPDATE;
 IF k.removed_at IS NOT NULL THEN RAISE EXCEPTION 'COUPLED_SUITE_REMOVED'; END IF;
 IF action='publish' THEN
  SELECT payload INTO p FROM public.coupled_parameter_suite WHERE release_id=k.draft_release_id;
  IF p IS NULL THEN RAISE EXCEPTION 'COUPLED_SUITE_PAYLOAD_REQUIRED'; END IF;
  IF EXISTS(SELECT 1 FROM public.simulation_preset_key other JOIN public.simulation_preset_value v ON v.release_id=other.current_release_id
   WHERE other.country_code=c AND other.category_code='COUPLED_SIMULATION_PROFILE' AND other.object_id<>k.object_id
    AND NOT other.stopped AND other.removed_at IS NULL AND (v.configuration->'projectTypes') ? (p->>'projectType'))
  THEN RAISE EXCEPTION 'COUPLED_SUITE_CLASS_ALREADY_PUBLISHED'; END IF;
 END IF;
 RETURN public.simulation_preset_write_v089(action,c,'COUPLED_SIMULATION_PROFILE',key,expected,configuration,actor);
END $$;
CREATE FUNCTION public.coupled_parameter_suite_remove(c text,key text,expected bigint,id uuid,actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE k public.simulation_preset_key;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('coupled-parameter-suite-publication'));
 SELECT * INTO k FROM public.simulation_preset_key WHERE country_code=c AND category_code='COUPLED_SIMULATION_PROFILE' AND preset_key=key FOR UPDATE;
 IF k.object_id IS NULL THEN RAISE EXCEPTION 'SIMULATION_PRESET_NOT_FOUND'; END IF;
 IF k.current_release_id IS DISTINCT FROM id THEN RAISE EXCEPTION 'COUPLED_SUITE_RELEASE_CONFLICT'; END IF;
 IF k.removed_at IS NULL THEN
  IF k.revision<>expected THEN RAISE EXCEPTION 'SIMULATION_PRESET_REVISION_CONFLICT'; END IF;
  UPDATE public.simulation_preset_key SET removed_at=now(),revision=revision+1 WHERE object_id=k.object_id RETURNING * INTO k;
 END IF;
 RETURN jsonb_build_object('presetKey',key,'removedAt',k.removed_at,'revision',k.revision);
END $$;
ALTER FUNCTION public.simulation_preset_write(text,text,text,text,bigint,jsonb,uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.coupled_parameter_suite_guard() OWNER TO yhcpower_app;
ALTER FUNCTION public.coupled_parameter_suite_payload(uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.coupled_parameter_suite_put(uuid,jsonb,uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.coupled_parameter_suite_profile_write(text,text,text,bigint,jsonb,uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.coupled_parameter_suite_remove(text,text,bigint,uuid,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.simulation_preset_write(text,text,text,text,bigint,jsonb,uuid),public.coupled_parameter_suite_guard(),
 public.coupled_parameter_suite_payload(uuid),public.coupled_parameter_suite_put(uuid,jsonb,uuid),public.coupled_parameter_suite_profile_write(text,text,text,bigint,jsonb,uuid),
 public.coupled_parameter_suite_remove(text,text,bigint,uuid,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.simulation_preset_write(text,text,text,text,bigint,jsonb,uuid),public.coupled_parameter_suite_payload(uuid),
 public.coupled_parameter_suite_put(uuid,jsonb,uuid),public.coupled_parameter_suite_profile_write(text,text,text,bigint,jsonb,uuid),
 public.coupled_parameter_suite_remove(text,text,bigint,uuid,uuid) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000090_coupled_parameter_suite');
COMMIT;
