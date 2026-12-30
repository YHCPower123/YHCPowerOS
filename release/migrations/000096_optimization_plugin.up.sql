BEGIN;
DO $$ BEGIN IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000095_weather_reference_hours' THEN RAISE EXCEPTION 'OPTIMIZATION_PLUGIN_REQUIRES095'; END IF; END $$;
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT simulation_preset_key_category_code_check;
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT simulation_preset_key_category_code_check CHECK(category_code IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN','FINANCIAL_CALCULATION_PLUGIN','OPTIMIZATION_ANALYSIS_PLUGIN'));
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT coupled_only_removal;
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT coupled_only_removal CHECK(removed_at IS NULL OR category_code IN ('COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN','FINANCIAL_CALCULATION_PLUGIN','OPTIMIZATION_ANALYSIS_PLUGIN'));
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT optimization_single_key CHECK(category_code<>'OPTIMIZATION_ANALYSIS_PLUGIN' OR preset_key='OPTIMIZATION_SENSITIVITY');
CREATE FUNCTION public.optimization_plugin_valid(v jsonb,complete boolean) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE root jsonb:=$schema${"$defs":{"Parameters":{"additionalProperties":false,"properties":{"pluginCode":{"const":"OPTIMIZATION_SENSITIVITY","title":"Plugincode","type":"string"},"defaultStepPercent":{"maxLength":16,"pattern":"^(?:0|[1-9][0-9]*)(?:\\.[0-9]{1,4})?$","title":"Defaultsteppercent","type":"string"},"stepsEachSide":{"const":3,"title":"Stepseachside","type":"integer"},"defaultMetric":{"const":"IRR","title":"Defaultmetric","type":"string"},"supportedModels":{"items":{"enum":["PV","WIND","STORAGE","CHARGING","DIESEL"],"type":"string"},"maxItems":5,"minItems":1,"title":"Supportedmodels","type":"array"},"notes":{"maxLength":2000,"title":"Notes","type":"string"}},"required":["pluginCode","defaultStepPercent","stepsEachSide","defaultMetric","supportedModels","notes"],"title":"Parameters","type":"object"},"SourceRef":{"additionalProperties":false,"properties":{"sourceId":{"format":"uuid","title":"Sourceid","type":"string"},"sourceTypeCode":{"pattern":"^[A-Z][A-Z0-9_]{1,63}$","title":"Sourcetypecode","type":"string"},"locator":{"minLength":1,"pattern":"\\S","title":"Locator","type":"string"},"version":{"anyOf":[{"minLength":1,"pattern":"\\S","type":"string"},{"type":"null"}],"default":null,"title":"Version"},"sha256":{"anyOf":[{"pattern":"^[0-9a-f]{64}$","type":"string"},{"type":"null"}],"default":null,"title":"Sha256"}},"required":["sourceId","sourceTypeCode","locator"],"title":"SourceRef","type":"object"},"Configuration":{"additionalProperties":false,"properties":{"category":{"const":"OPTIMIZATION_ANALYSIS_PLUGIN","title":"Category","type":"string"},"countryCode":{"pattern":"^[A-Z]{2}$","title":"Countrycode","type":"string"},"presetKey":{"const":"OPTIMIZATION_SENSITIVITY","title":"Presetkey","type":"string"},"name":{"maxLength":1000,"minLength":1,"pattern":"\\S","title":"Name","type":"string"},"projectTypes":{"items":{"enum":["RESIDENTIAL","COMMERCIAL_INDUSTRIAL","UTILITY_SCALE"],"type":"string"},"maxItems":3,"minItems":3,"title":"Projecttypes","type":"array"},"contractVersion":{"const":"1.0.0","title":"Contractversion","type":"string"},"methodVersion":{"const":"OPTIMIZATION_MEMORY_V1","title":"Methodversion","type":"string"},"sourceRefs":{"items":{"$ref":"#/$defs/SourceRef"},"maxItems":100,"title":"Sourcerefs","type":"array"},"parameters":{"$ref":"#/$defs/Parameters"}},"required":["category","countryCode","presetKey","name","projectTypes","contractVersion","methodVersion","sourceRefs","parameters"],"title":"Configuration","type":"object"}},"additionalProperties":false,"properties":{"category":{"const":"OPTIMIZATION_ANALYSIS_PLUGIN","title":"Category","type":"string"},"countryCode":{"pattern":"^[A-Z]{2}$","title":"Countrycode","type":"string"},"presetKey":{"const":"OPTIMIZATION_SENSITIVITY","title":"Presetkey","type":"string"},"name":{"maxLength":1000,"minLength":1,"pattern":"\\S","title":"Name","type":"string"},"projectTypes":{"items":{"enum":["RESIDENTIAL","COMMERCIAL_INDUSTRIAL","UTILITY_SCALE"],"type":"string"},"maxItems":3,"minItems":3,"title":"Projecttypes","type":"array"},"contractVersion":{"const":"1.0.0","title":"Contractversion","type":"string"},"methodVersion":{"const":"OPTIMIZATION_MEMORY_V1","title":"Methodversion","type":"string"},"sourceRefs":{"items":{"$ref":"#/$defs/SourceRef"},"maxItems":100,"title":"Sourcerefs","type":"array"},"parameters":{"$ref":"#/$defs/Parameters"}},"required":["category","countryCode","presetKey","name","projectTypes","contractVersion","methodVersion","sourceRefs","parameters"],"title":"Configuration","type":"object","$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://contracts.yhcpower.local/optimization-analysis/v1/schema.json","$ref":"#/$defs/Configuration"}$schema$::jsonb;
BEGIN
 IF NOT public.data_recognition_schema_valid(v,root,root) THEN RETURN false; END IF;
 IF (SELECT count(DISTINCT p) FROM jsonb_array_elements_text(v->'projectTypes') p)<>3 THEN RETURN false; END IF;
 IF (SELECT count(DISTINCT m) FROM jsonb_array_elements_text(v#>'{parameters,supportedModels}') m)<>jsonb_array_length(v#>'{parameters,supportedModels}') THEN RETURN false; END IF;
 IF (v#>>'{parameters,defaultStepPercent}')::numeric<=0 OR (v#>>'{parameters,defaultStepPercent}')::numeric>33.3333 THEN RETURN false; END IF;
 RETURN NOT complete OR jsonb_array_length(v->'sourceRefs')>0;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
ALTER FUNCTION public.simulation_preset_valid(jsonb,boolean) RENAME TO simulation_preset_valid_v095;
CREATE FUNCTION public.simulation_preset_valid(v jsonb,complete boolean) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF v->>'category'='OPTIMIZATION_ANALYSIS_PLUGIN' THEN RETURN public.optimization_plugin_valid(v,complete); END IF;
 RETURN public.simulation_preset_valid_v095(v,complete);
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
 IF category IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN','FINANCIAL_CALCULATION_PLUGIN','OPTIMIZATION_ANALYSIS_PLUGIN') AND current_user<>'yhcpower_app' THEN
  RAISE EXCEPTION 'SIMULATION_PRESET_OWNER_REQUIRED';
 END IF;
 RETURN COALESCE(NEW,OLD);
END $$;
CREATE FUNCTION public.optimization_plugin_write(action text,c text,expected bigint,configuration jsonb,actor uuid,proof text,expected_release uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE state public.simulation_preset_key; id uuid; version integer; s jsonb; hash text; required_proof text;
BEGIN
 IF c IS NULL OR c !~ '^[A-Z]{2}$' OR expected IS NULL OR expected<0 OR expected>=9007199254740991 OR actor IS NULL THEN RAISE EXCEPTION 'OPTIMIZATION_PLUGIN_INPUT_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('optimization-plugin:'||c,0));
 SELECT * INTO state FROM public.simulation_preset_key WHERE country_code=c AND category_code='OPTIMIZATION_ANALYSIS_PLUGIN' AND preset_key='OPTIMIZATION_SENSITIVITY' FOR UPDATE;
 IF state.removed_at IS NOT NULL THEN RAISE EXCEPTION 'OPTIMIZATION_PLUGIN_REMOVED'; END IF;
 IF coalesce(state.revision,0)<>expected THEN RAISE EXCEPTION 'OPTIMIZATION_PLUGIN_REVISION_CONFLICT'; END IF;
 IF action='save' THEN
  IF configuration IS NULL OR NOT public.optimization_plugin_valid(configuration,false) OR configuration->>'countryCode'<>c THEN RAISE EXCEPTION 'OPTIMIZATION_PLUGIN_INPUT_INVALID'; END IF;
  IF state.object_id IS NULL THEN
   state.object_id:=gen_random_uuid();
   INSERT INTO public.catalog_object(object_id,category_code,scope_type,owner_oem_id,created_at,created_by) VALUES(state.object_id,'OPTIMIZATION_ANALYSIS_PLUGIN','GLOBAL',NULL,now(),actor);
   INSERT INTO public.simulation_preset_key(object_id,country_code,category_code,preset_key,revision) VALUES(state.object_id,c,'OPTIMIZATION_ANALYSIS_PLUGIN','OPTIMIZATION_SENSITIVITY',0);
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
  IF state.draft_release_id IS NULL THEN RAISE EXCEPTION 'OPTIMIZATION_PLUGIN_DRAFT_MISSING'; END IF;
  SELECT v.configuration,v.content_sha256 INTO configuration,hash FROM public.simulation_preset_value v WHERE v.release_id=state.draft_release_id;
  IF NOT public.optimization_plugin_valid(configuration,true) THEN RAISE EXCEPTION 'OPTIMIZATION_PLUGIN_INCOMPLETE'; END IF;
  required_proof:=encode(sha256(convert_to(public.simulation_preset_canonical(jsonb_build_object('revision',expected,'contentSha256',hash,'contractVersion','1.0.0')),'UTF8')),'hex');
  IF proof IS DISTINCT FROM required_proof THEN RAISE EXCEPTION 'OPTIMIZATION_PLUGIN_VALIDATION_CONFLICT'; END IF;
  IF state.current_release_id IS NOT NULL THEN UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=state.current_release_id AND status='PUBLISHED'; END IF;
  UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by=actor WHERE release_id=state.draft_release_id;
  UPDATE public.simulation_preset_key SET current_release_id=state.draft_release_id,draft_release_id=NULL,stopped=false,revision=expected+1 WHERE object_id=state.object_id;
 ELSIF action IN ('stop','remove') THEN
  IF state.object_id IS NULL THEN RAISE EXCEPTION 'OPTIMIZATION_PLUGIN_NOT_FOUND'; END IF;
  IF state.current_release_id IS DISTINCT FROM expected_release THEN RAISE EXCEPTION 'OPTIMIZATION_PLUGIN_RELEASE_CONFLICT'; END IF;
  IF action='stop' AND (state.current_release_id IS NULL OR state.stopped) THEN RAISE EXCEPTION 'OPTIMIZATION_PLUGIN_NOT_PUBLISHED'; END IF;
  UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=state.current_release_id AND status='PUBLISHED';
  UPDATE public.simulation_preset_key SET stopped=true,removed_at=CASE WHEN action='remove' THEN now() ELSE NULL END,revision=expected+1 WHERE object_id=state.object_id;
 ELSE RAISE EXCEPTION 'OPTIMIZATION_PLUGIN_INPUT_INVALID'; END IF;
 RETURN public.simulation_preset_state(c,'OPTIMIZATION_ANALYSIS_PLUGIN','OPTIMIZATION_SENSITIVITY');
END $$;

ALTER FUNCTION public.optimization_plugin_valid(jsonb,boolean) OWNER TO yhcpower_app;
ALTER FUNCTION public.simulation_preset_valid(jsonb,boolean) OWNER TO yhcpower_app;
ALTER FUNCTION public.optimization_plugin_write(text,text,bigint,jsonb,uuid,text,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.optimization_plugin_valid(jsonb,boolean),public.simulation_preset_valid(jsonb,boolean),public.simulation_preset_valid_v095(jsonb,boolean),public.optimization_plugin_write(text,text,bigint,jsonb,uuid,text,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.optimization_plugin_write(text,text,bigint,jsonb,uuid,text,uuid) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000096_optimization_plugin');
COMMIT;
