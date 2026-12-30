BEGIN;
DO $$ BEGIN IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000091_data_recognition_plugin' THEN RAISE EXCEPTION 'FINANCIAL_CAPABILITY_REQUIRES091'; END IF; END $$;
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT simulation_preset_key_category_code_check;
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT simulation_preset_key_category_code_check CHECK(category_code IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN','FINANCIAL_CALCULATION_PLUGIN'));
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT coupled_only_removal;
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT coupled_only_removal CHECK(removed_at IS NULL OR category_code IN ('COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN','FINANCIAL_CALCULATION_PLUGIN'));
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT financial_single_key CHECK(category_code<>'FINANCIAL_CALCULATION_PLUGIN' OR preset_key='COUNTRY_FINANCE_DEFAULT');
CREATE FUNCTION public.financial_capability_valid(v jsonb,complete boolean) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE root jsonb:=$schema${"$defs":{"Parameters":{"additionalProperties":false,"properties":{"pluginCode":{"const":"COUNTRY_FINANCE_DEFAULT","title":"Plugincode","type":"string"},"taxMethodVersion":{"anyOf":[{"const":"CN_FIRST_YEAR_PROFIT_TIERS_V1","type":"string"},{"type":"null"}],"title":"Taxmethodversion"},"tiers":{"$ref":"#/$defs/TaxTiers"}},"required":["pluginCode","taxMethodVersion","tiers"],"title":"Parameters","type":"object"},"SourceRef":{"additionalProperties":false,"properties":{"sourceId":{"format":"uuid","title":"Sourceid","type":"string"},"sourceTypeCode":{"pattern":"^[A-Z][A-Z0-9_]{1,63}$","title":"Sourcetypecode","type":"string"},"locator":{"minLength":1,"pattern":"\\S","title":"Locator","type":"string"},"version":{"anyOf":[{"minLength":1,"pattern":"\\S","type":"string"},{"type":"null"}],"default":null,"title":"Version"},"sha256":{"anyOf":[{"pattern":"^[0-9a-f]{64}$","type":"string"},{"type":"null"}],"default":null,"title":"Sha256"}},"required":["sourceId","sourceTypeCode","locator"],"title":"SourceRef","type":"object"},"TaxRates":{"additionalProperties":false,"properties":{"vatRatio":{"anyOf":[{"maxLength":64,"pattern":"^(?:0|[1-9][0-9]*)(?:\\.[0-9]{1,24})?$","type":"string"},{"type":"null"}],"title":"Vatratio"},"localEducationRatio":{"anyOf":[{"maxLength":64,"pattern":"^(?:0|[1-9][0-9]*)(?:\\.[0-9]{1,24})?$","type":"string"},{"type":"null"}],"title":"Localeducationratio"},"cityConstructionRatio":{"anyOf":[{"maxLength":64,"pattern":"^(?:0|[1-9][0-9]*)(?:\\.[0-9]{1,24})?$","type":"string"},{"type":"null"}],"title":"Cityconstructionratio"},"educationRatio":{"anyOf":[{"maxLength":64,"pattern":"^(?:0|[1-9][0-9]*)(?:\\.[0-9]{1,24})?$","type":"string"},{"type":"null"}],"title":"Educationratio"},"propertyRatio":{"anyOf":[{"maxLength":64,"pattern":"^(?:0|[1-9][0-9]*)(?:\\.[0-9]{1,24})?$","type":"string"},{"type":"null"}],"title":"Propertyratio"},"landUseRatio":{"anyOf":[{"maxLength":64,"pattern":"^(?:0|[1-9][0-9]*)(?:\\.[0-9]{1,24})?$","type":"string"},{"type":"null"}],"title":"Landuseratio"},"incomeTaxRatio":{"anyOf":[{"maxLength":64,"pattern":"^(?:0|[1-9][0-9]*)(?:\\.[0-9]{1,24})?$","type":"string"},{"type":"null"}],"title":"Incometaxratio"}},"required":["vatRatio","localEducationRatio","cityConstructionRatio","educationRatio","propertyRatio","landUseRatio","incomeTaxRatio"],"title":"TaxRates","type":"object"},"TaxTiers":{"additionalProperties":false,"properties":{"LOW":{"$ref":"#/$defs/TaxRates"},"MIDDLE":{"$ref":"#/$defs/TaxRates"},"HIGH":{"$ref":"#/$defs/TaxRates"}},"required":["LOW","MIDDLE","HIGH"],"title":"TaxTiers","type":"object"},"FinancialReference":{"additionalProperties":false,"properties":{"objectId":{"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$","title":"Objectid","type":"string"},"releaseId":{"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$","title":"Releaseid","type":"string"},"version":{"maximum":9007199254740991,"minimum":1,"title":"Version","type":"integer"},"countryCode":{"pattern":"^[A-Z]{2}$","title":"Countrycode","type":"string"},"presetKey":{"const":"COUNTRY_FINANCE_DEFAULT","title":"Presetkey","type":"string"},"name":{"maxLength":1000,"minLength":1,"pattern":"\\S","title":"Name","type":"string"},"contractVersion":{"const":"1.0.0","title":"Contractversion","type":"string"},"methodVersion":{"const":"MODEL_FINANCIAL_STATEMENTS_V1","title":"Methodversion","type":"string"},"contentSha256":{"pattern":"^[a-f0-9]{64}$","title":"Contentsha256","type":"string"}},"required":["objectId","releaseId","version","countryCode","presetKey","name","contractVersion","methodVersion","contentSha256"],"title":"FinancialReference","type":"object"},"FinancialBinding":{"additionalProperties":false,"properties":{"schemaVersion":{"const":1,"title":"Schemaversion","type":"integer"},"countryCode":{"pattern":"^[A-Z]{2}$","title":"Countrycode","type":"string"},"reference":{"$ref":"#/$defs/FinancialReference"},"taxMethodVersion":{"const":"CN_FIRST_YEAR_PROFIT_TIERS_V1","title":"Taxmethodversion","type":"string"},"financeMethodVersion":{"const":"MODEL_FINANCIAL_STATEMENTS_V1","title":"Financemethodversion","type":"string"},"runtimeIdentity":{"pattern":"^[a-f0-9]{64}$","title":"Runtimeidentity","type":"string"},"adoptionRevision":{"maximum":9007199254740991,"minimum":1,"title":"Adoptionrevision","type":"integer"}},"required":["schemaVersion","countryCode","reference","taxMethodVersion","financeMethodVersion","runtimeIdentity","adoptionRevision"],"title":"FinancialBinding","type":"object"},"Configuration":{"additionalProperties":false,"properties":{"category":{"const":"FINANCIAL_CALCULATION_PLUGIN","title":"Category","type":"string"},"countryCode":{"pattern":"^[A-Z]{2}$","title":"Countrycode","type":"string"},"presetKey":{"const":"COUNTRY_FINANCE_DEFAULT","title":"Presetkey","type":"string"},"name":{"maxLength":1000,"minLength":1,"pattern":"\\S","title":"Name","type":"string"},"projectTypes":{"items":{"enum":["RESIDENTIAL","COMMERCIAL_INDUSTRIAL","UTILITY_SCALE"],"type":"string"},"maxItems":3,"minItems":3,"title":"Projecttypes","type":"array"},"contractVersion":{"const":"1.0.0","title":"Contractversion","type":"string"},"methodVersion":{"const":"MODEL_FINANCIAL_STATEMENTS_V1","title":"Methodversion","type":"string"},"sourceRefs":{"items":{"$ref":"#/$defs/SourceRef"},"maxItems":100,"title":"Sourcerefs","type":"array"},"parameters":{"$ref":"#/$defs/Parameters"}},"required":["category","countryCode","presetKey","name","projectTypes","contractVersion","methodVersion","sourceRefs","parameters"],"title":"Configuration","type":"object"}},"additionalProperties":false,"properties":{"category":{"const":"FINANCIAL_CALCULATION_PLUGIN","title":"Category","type":"string"},"countryCode":{"pattern":"^[A-Z]{2}$","title":"Countrycode","type":"string"},"presetKey":{"const":"COUNTRY_FINANCE_DEFAULT","title":"Presetkey","type":"string"},"name":{"maxLength":1000,"minLength":1,"pattern":"\\S","title":"Name","type":"string"},"projectTypes":{"items":{"enum":["RESIDENTIAL","COMMERCIAL_INDUSTRIAL","UTILITY_SCALE"],"type":"string"},"maxItems":3,"minItems":3,"title":"Projecttypes","type":"array"},"contractVersion":{"const":"1.0.0","title":"Contractversion","type":"string"},"methodVersion":{"const":"MODEL_FINANCIAL_STATEMENTS_V1","title":"Methodversion","type":"string"},"sourceRefs":{"items":{"$ref":"#/$defs/SourceRef"},"maxItems":100,"title":"Sourcerefs","type":"array"},"parameters":{"$ref":"#/$defs/Parameters"}},"required":["category","countryCode","presetKey","name","projectTypes","contractVersion","methodVersion","sourceRefs","parameters"],"title":"Configuration","type":"object","$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://contracts.yhcpower.local/financial-capability/v1/schema.json","$ref":"#/$defs/Configuration"}$schema$::jsonb; tier text; k text; x jsonb;
BEGIN
 IF NOT public.data_recognition_schema_valid(v,root,root) THEN RETURN false; END IF;
 IF (SELECT count(DISTINCT p) FROM jsonb_array_elements_text(v->'projectTypes') p)<>3 THEN RETURN false; END IF;
 IF v#>>'{parameters,taxMethodVersion}'='CN_FIRST_YEAR_PROFIT_TIERS_V1' AND v->>'countryCode'<>'CN' THEN RETURN false; END IF;
 IF complete AND (jsonb_array_length(v->'sourceRefs')=0 OR v#>>'{parameters,taxMethodVersion}' IS NULL) THEN RETURN false; END IF;
 FOREACH tier IN ARRAY ARRAY['LOW','MIDDLE','HIGH'] LOOP
  FOR k,x IN SELECT * FROM jsonb_each(v#>ARRAY['parameters','tiers',tier]) LOOP
   IF x='null'::jsonb THEN IF complete THEN RETURN false; END IF;
   ELSIF (x#>>'{}')::numeric<0 OR (x#>>'{}')::numeric>1 THEN RETURN false; END IF;
  END LOOP;
 END LOOP;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
ALTER FUNCTION public.simulation_preset_valid(jsonb,boolean) RENAME TO simulation_preset_valid_v091;
CREATE FUNCTION public.simulation_preset_valid(v jsonb,complete boolean) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF v->>'category'='FINANCIAL_CALCULATION_PLUGIN' THEN RETURN public.financial_capability_valid(v,complete); END IF;
 RETURN public.simulation_preset_valid_v091(v,complete);
END $$;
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
 IF category IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN','FINANCIAL_CALCULATION_PLUGIN') AND current_user<>'yhcpower_app' THEN
  RAISE EXCEPTION 'SIMULATION_PRESET_OWNER_REQUIRED';
 END IF;
 RETURN COALESCE(NEW,OLD);
END $$;
CREATE FUNCTION public.financial_capability_write(action text,c text,expected bigint,configuration jsonb,actor uuid,proof text,expected_release uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE state public.simulation_preset_key; id uuid; version integer; s jsonb; hash text; required_proof text;
BEGIN
 IF c IS NULL OR c !~ '^[A-Z]{2}$' OR expected IS NULL OR expected<0 OR expected>=9007199254740991 OR actor IS NULL THEN RAISE EXCEPTION 'FINANCIAL_CAPABILITY_INPUT_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('financial-capability:'||c,0));
 SELECT * INTO state FROM public.simulation_preset_key WHERE country_code=c AND category_code='FINANCIAL_CALCULATION_PLUGIN' AND preset_key='COUNTRY_FINANCE_DEFAULT' FOR UPDATE;
 IF state.removed_at IS NOT NULL THEN RAISE EXCEPTION 'FINANCIAL_CAPABILITY_REMOVED'; END IF;
 IF coalesce(state.revision,0)<>expected THEN RAISE EXCEPTION 'FINANCIAL_CAPABILITY_REVISION_CONFLICT'; END IF;
 IF action='save' THEN
  IF configuration IS NULL OR NOT public.financial_capability_valid(configuration,false) OR configuration->>'countryCode'<>c THEN RAISE EXCEPTION 'FINANCIAL_CAPABILITY_INPUT_INVALID'; END IF;
  IF state.object_id IS NULL THEN
   state.object_id:=gen_random_uuid();
   INSERT INTO public.catalog_object(object_id,category_code,scope_type,owner_oem_id,created_at,created_by) VALUES(state.object_id,'FINANCIAL_CALCULATION_PLUGIN','GLOBAL',NULL,now(),actor);
   INSERT INTO public.simulation_preset_key(object_id,country_code,category_code,preset_key,revision) VALUES(state.object_id,c,'FINANCIAL_CALCULATION_PLUGIN','COUNTRY_FINANCE_DEFAULT',0);
  END IF;
  id:=state.draft_release_id;
  IF id IS NULL THEN
   id:=gen_random_uuid();SELECT coalesce(max(r.version),0)+1 INTO version FROM public.catalog_release r WHERE r.object_id=state.object_id;
   INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,published_at,published_by,schema_version) VALUES(id,state.object_id,version,'DRAFT',now(),NULL,now(),actor,NULL,NULL,'1.0.0');
  END IF;
  hash:=encode(sha256(convert_to(public.simulation_preset_canonical(configuration),'UTF8')),'hex');
  INSERT INTO public.simulation_preset_value(release_id,configuration,contract_version,content_sha256,updated_by) VALUES(id,configuration,'1.0.0',hash,actor)
   ON CONFLICT(release_id) DO UPDATE SET configuration=excluded.configuration,content_sha256=excluded.content_sha256,updated_by=excluded.updated_by;
  DELETE FROM public.catalog_release_source WHERE release_id=id;
  FOR s IN SELECT value FROM jsonb_array_elements(configuration->'sourceRefs') LOOP
   INSERT INTO public.catalog_release_source(source_id,release_id,source_type_code,locator,source_version,sha256) VALUES((s->>'sourceId')::uuid,id,s->>'sourceTypeCode',s->>'locator',s->>'version',s->>'sha256');
  END LOOP;
  UPDATE public.simulation_preset_key SET draft_release_id=id,revision=expected+1 WHERE object_id=state.object_id;
 ELSIF action='publish' THEN
  IF state.draft_release_id IS NULL THEN RAISE EXCEPTION 'FINANCIAL_CAPABILITY_DRAFT_MISSING'; END IF;
  SELECT v.configuration,v.content_sha256 INTO configuration,hash FROM public.simulation_preset_value v WHERE v.release_id=state.draft_release_id;
  IF NOT public.financial_capability_valid(configuration,true) THEN RAISE EXCEPTION 'FINANCIAL_CAPABILITY_INCOMPLETE'; END IF;
  required_proof:=encode(sha256(convert_to(public.simulation_preset_canonical(jsonb_build_object('revision',expected,'contentSha256',hash,'contractVersion','1.0.0')),'UTF8')),'hex');
  IF proof IS DISTINCT FROM required_proof THEN RAISE EXCEPTION 'FINANCIAL_CAPABILITY_VALIDATION_CONFLICT'; END IF;
  IF state.current_release_id IS NOT NULL THEN UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=state.current_release_id AND status='PUBLISHED'; END IF;
  UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by=actor WHERE release_id=state.draft_release_id;
  UPDATE public.simulation_preset_key SET current_release_id=state.draft_release_id,draft_release_id=NULL,stopped=false,revision=expected+1 WHERE object_id=state.object_id;
 ELSIF action IN ('stop','remove') THEN
  IF state.object_id IS NULL THEN RAISE EXCEPTION 'FINANCIAL_CAPABILITY_NOT_FOUND'; END IF;
  IF state.current_release_id IS DISTINCT FROM expected_release THEN RAISE EXCEPTION 'FINANCIAL_CAPABILITY_RELEASE_CONFLICT'; END IF;
  IF action='stop' AND (state.current_release_id IS NULL OR state.stopped) THEN RAISE EXCEPTION 'FINANCIAL_CAPABILITY_NOT_PUBLISHED'; END IF;
  UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=state.current_release_id AND status='PUBLISHED';
  UPDATE public.simulation_preset_key SET stopped=true,removed_at=CASE WHEN action='remove' THEN now() ELSE NULL END,revision=expected+1 WHERE object_id=state.object_id;
 ELSE RAISE EXCEPTION 'FINANCIAL_CAPABILITY_INPUT_INVALID'; END IF;
 RETURN public.simulation_preset_state(c,'FINANCIAL_CALCULATION_PLUGIN','COUNTRY_FINANCE_DEFAULT');
END $$;

ALTER FUNCTION public.financial_capability_valid(jsonb,boolean) OWNER TO yhcpower_app;
ALTER FUNCTION public.simulation_preset_valid(jsonb,boolean) OWNER TO yhcpower_app;
ALTER FUNCTION public.financial_capability_write(text,text,bigint,jsonb,uuid,text,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.financial_capability_valid(jsonb,boolean),public.simulation_preset_valid(jsonb,boolean),public.simulation_preset_valid_v091(jsonb,boolean),public.financial_capability_write(text,text,bigint,jsonb,uuid,text,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.financial_capability_write(text,text,bigint,jsonb,uuid,text,uuid) TO yhcpower_runtime;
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
  EXISTS(SELECT 1 FROM jsonb_object_keys(NEW.payload) x WHERE x NOT IN ('contractVersion','countryCode','projectType','profileReference','models','commonFinance','sourceRefs','financialPolicy')) OR
  NEW.payload->>'contractVersion' NOT IN ('1.0.0','2.0.0') OR NEW.payload->>'countryCode' IS DISTINCT FROM k.country_code OR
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
 IF NEW.payload->>'contractVersion'='2.0.0' THEN
  IF NEW.payload->'financialPolicy' IS DISTINCT FROM '{"mode":"COUNTRY_CURRENT","category":"FINANCIAL_CALCULATION_PLUGIN","presetKey":"COUNTRY_FINANCE_DEFAULT"}'::jsonb
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(NEW.payload#>'{commonFinance,values}') x WHERE x LIKE 'taxes.tiers.%')
   OR jsonb_path_exists(NEW.payload,'$.models.*.changes.economicProfiles.*.taxParameters.tiers') THEN RAISE EXCEPTION 'TAX_RULE_OWNED_BY_FINANCE'; END IF;
 ELSIF NEW.payload ? 'financialPolicy' THEN RAISE EXCEPTION 'COUPLED_SUITE_PAYLOAD_INVALID'; END IF;
 RETURN NEW;
END $$;
INSERT INTO public.schema_migration(version) VALUES('000092_financial_capability');
COMMIT;
