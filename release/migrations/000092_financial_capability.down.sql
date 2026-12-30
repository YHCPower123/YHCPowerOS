BEGIN;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.simulation_preset_key WHERE category_code='FINANCIAL_CALCULATION_PLUGIN') THEN RAISE EXCEPTION 'FINANCIAL_HISTORY_MUST_BE_RETAINED'; END IF; END $$;
DROP FUNCTION public.financial_capability_write(text,text,bigint,jsonb,uuid,text,uuid);
DROP FUNCTION public.simulation_preset_valid(jsonb,boolean);
ALTER FUNCTION public.simulation_preset_valid_v091(jsonb,boolean) RENAME TO simulation_preset_valid;
DROP FUNCTION public.financial_capability_valid(jsonb,boolean);
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT financial_single_key;
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT simulation_preset_key_category_code_check;
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT simulation_preset_key_category_code_check CHECK(category_code IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN'));
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT coupled_only_removal;
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT coupled_only_removal CHECK(removed_at IS NULL OR category_code IN ('COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN'));
CREATE OR REPLACE FUNCTION public.simulation_preset_owned_guard() RETURNS trigger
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
 IF category IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN') AND current_user<>'yhcpower_app' THEN
  RAISE EXCEPTION 'SIMULATION_PRESET_OWNER_REQUIRED';
 END IF;
 RETURN COALESCE(NEW,OLD);
END $$;
CREATE OR REPLACE FUNCTION public.coupled_parameter_suite_guard() RETURNS trigger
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
DELETE FROM public.schema_migration WHERE version='000092_financial_capability';
COMMIT;
