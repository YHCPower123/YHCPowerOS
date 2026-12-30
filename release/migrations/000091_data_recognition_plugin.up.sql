BEGIN;
DO $$ BEGIN IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000090_coupled_parameter_suite' THEN RAISE EXCEPTION 'DATA_RECOGNITION_REQUIRES090'; END IF; END $$;
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT simulation_preset_key_category_code_check;
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT simulation_preset_key_category_code_check CHECK(category_code IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN'));
ALTER TABLE public.simulation_preset_key DROP CONSTRAINT coupled_only_removal;
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT coupled_only_removal CHECK(removed_at IS NULL OR category_code IN ('COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN'));
ALTER TABLE public.simulation_preset_key ADD CONSTRAINT recognition_single_key CHECK(category_code<>'DATA_RECOGNITION_PLUGIN' OR preset_key='LOAD_BILL_RECOGNITION');
-- A deliberately small, closed JSON Schema subset, not an executable rule language.
CREATE FUNCTION public.data_recognition_schema_valid(v jsonb,s jsonb,root jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE k text; child jsonb; typ text; n numeric;
BEGIN
 IF s ? '$ref' THEN
  IF s->>'$ref' NOT LIKE '#/$defs/%' THEN RETURN false; END IF;
  RETURN public.data_recognition_schema_valid(v,root#>ARRAY['$defs',substr(s->>'$ref',9)],root);
 END IF;
 IF s IS NULL THEN RETURN false; END IF;
 IF s ? 'anyOf' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'anyOf') x WHERE public.data_recognition_schema_valid(v,x,root)) THEN RETURN false; END IF;
 IF s ? 'const' AND v IS DISTINCT FROM s->'const' THEN RETURN false; END IF;
 IF s ? 'enum' AND NOT (s->'enum') @> jsonb_build_array(v) THEN RETURN false; END IF;
 typ:=s->>'type';
 IF typ IS NOT NULL AND (v IS NULL OR CASE typ WHEN 'integer' THEN jsonb_typeof(v)<>'number' OR v::text !~ '^-?[0-9]+$' ELSE jsonb_typeof(v)<>typ END) THEN RETURN false; END IF;
 IF jsonb_typeof(v)='object' THEN
  IF s ? 'required' AND NOT v ?& ARRAY(SELECT jsonb_array_elements_text(s->'required')) THEN RETURN false; END IF;
  FOR k,child IN SELECT * FROM jsonb_each(v) LOOP
   IF s->'properties' ? k THEN
    IF NOT public.data_recognition_schema_valid(child,s#>ARRAY['properties',k],root) THEN RETURN false; END IF;
   ELSIF s->'additionalProperties'='false'::jsonb THEN RETURN false; END IF;
  END LOOP;
 ELSIF jsonb_typeof(v)='array' THEN
  n:=jsonb_array_length(v);
  IF n<coalesce((s->>'minItems')::int,0) OR n>coalesce((s->>'maxItems')::int,2147483647) THEN RETURN false; END IF;
  IF s->>'uniqueItems'='true' AND n<>(SELECT count(DISTINCT x) FROM jsonb_array_elements(v) x) THEN RETURN false; END IF;
  IF s ? 'items' AND EXISTS(SELECT 1 FROM jsonb_array_elements(v) x WHERE NOT public.data_recognition_schema_valid(x,s->'items',root)) THEN RETURN false; END IF;
 ELSIF jsonb_typeof(v)='string' THEN
  k:=v#>>'{}';
  IF length(k)<coalesce((s->>'minLength')::int,0) OR length(k)>coalesce((s->>'maxLength')::int,2147483647) OR s ? 'pattern' AND k !~ (s->>'pattern') THEN RETURN false; END IF;
 ELSIF jsonb_typeof(v)='number' THEN
  n:=v::text::numeric;
  IF s ? 'minimum' AND n<(s->>'minimum')::numeric OR s ? 'maximum' AND n>(s->>'maximum')::numeric THEN RETURN false; END IF;
 END IF;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
CREATE FUNCTION public.data_recognition_valid(v jsonb,complete boolean) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE root jsonb:=$schema${"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://contracts.yhcpower.local/data-recognition/v1/schema.json","title":"Load and bill recognition rules and intake receipts v1","$defs":{"AiRules":{"additionalProperties":false,"properties":{"state":{"const":"DISCONNECTED","title":"State","type":"string"},"stages":{"items":{"$ref":"#/$defs/AiStage"},"maxItems":2,"minItems":2,"title":"Stages","type":"array"},"loadPrompt":{"anyOf":[{"maxLength":16000,"type":"string"},{"type":"null"}],"title":"Loadprompt"},"billPrompt":{"anyOf":[{"maxLength":16000,"type":"string"},{"type":"null"}],"title":"Billprompt"},"candidateVersion":{"const":"1.0.0","title":"Candidateversion","type":"string"},"requireConfirmation":{"const":true,"title":"Requireconfirmation","type":"boolean"}},"required":["state","stages","loadPrompt","billPrompt","candidateVersion","requireConfirmation"],"title":"AiRules","type":"object"},"AiStage":{"additionalProperties":false,"properties":{"role":{"enum":["VISION","STRUCTURE"],"title":"Role","type":"string"},"provider":{"enum":["QWEN","DEEPSEEK"],"title":"Provider","type":"string"},"modelVersion":{"anyOf":[{"maxLength":1000,"minLength":1,"pattern":"\\S","type":"string"},{"type":"null"}],"title":"Modelversion"}},"required":["role","provider","modelVersion"],"title":"AiStage","type":"object"},"BillFieldRule":{"additionalProperties":false,"properties":{"key":{"enum":["month","totalKwh","bandKwh","bandPrices","basicChargeMethod","maximumDemandKw","tariffScope","loadPolicy","spotNodeId","touPlan"],"title":"Key","type":"string"},"label":{"maxLength":1000,"minLength":1,"pattern":"\\S","title":"Label","type":"string"},"aliases":{"items":{"maxLength":1000,"minLength":1,"pattern":"\\S","type":"string"},"maxItems":30,"title":"Aliases","type":"array"},"required":{"title":"Required","type":"boolean"}},"required":["key","label","aliases","required"],"title":"BillFieldRule","type":"object"},"BillRules":{"additionalProperties":false,"properties":{"enabled":{"title":"Enabled","type":"boolean"},"method":{"const":"BILL_ENTRY_NORMALIZATION_V1","title":"Method","type":"string"},"fields":{"items":{"$ref":"#/$defs/BillFieldRule"},"maxItems":10,"minItems":10,"title":"Fields","type":"array"}},"required":["enabled","method","fields"],"title":"BillRules","type":"object"},"LoadField":{"additionalProperties":false,"properties":{"key":{"enum":["DATETIME","DATE","TIME","DATA"],"title":"Key","type":"string"},"label":{"maxLength":1000,"minLength":1,"pattern":"\\S","title":"Label","type":"string"},"aliases":{"items":{"maxLength":1000,"minLength":1,"pattern":"\\S","type":"string"},"maxItems":30,"title":"Aliases","type":"array"},"required":{"title":"Required","type":"boolean"}},"required":["key","label","aliases","required"],"title":"LoadField","type":"object"},"LoadRules":{"additionalProperties":false,"properties":{"enabled":{"title":"Enabled","type":"boolean"},"method":{"const":"LOAD_IMPORT_HOURLY_V1","title":"Method","type":"string"},"inputTypes":{"items":{"enum":["CUMULATIVE","POWER","ENERGY"],"type":"string"},"maxItems":3,"minItems":1,"title":"Inputtypes","type":"array","uniqueItems":true},"formats":{"items":{"enum":["WIDE","LONG"],"type":"string"},"maxItems":2,"minItems":1,"title":"Formats","type":"array","uniqueItems":true},"intervals":{"items":{"enum":[15,30,60],"type":"integer"},"maxItems":3,"minItems":1,"title":"Intervals","type":"array","uniqueItems":true},"defaultType":{"enum":["CUMULATIVE","POWER","ENERGY"],"title":"Defaulttype","type":"string"},"defaultFormat":{"enum":["WIDE","LONG"],"title":"Defaultformat","type":"string"},"defaultInterval":{"enum":[15,30,60],"title":"Defaultinterval","type":"integer"},"maxFileBytes":{"maximum":33554432,"minimum":1,"title":"Maxfilebytes","type":"integer"},"maxRows":{"maximum":100000,"minimum":2,"title":"Maxrows","type":"integer"},"maxColumns":{"maximum":128,"minimum":2,"title":"Maxcolumns","type":"integer"},"maxCells":{"maximum":2000000,"minimum":4,"title":"Maxcells","type":"integer"},"maxExpandedBytes":{"maximum":268435456,"minimum":1,"title":"Maxexpandedbytes","type":"integer"},"previewRows":{"const":50,"title":"Previewrows","type":"integer"},"fields":{"items":{"$ref":"#/$defs/LoadField"},"maxItems":4,"minItems":4,"title":"Fields","type":"array"}},"required":["enabled","method","inputTypes","formats","intervals","defaultType","defaultFormat","defaultInterval","maxFileBytes","maxRows","maxColumns","maxCells","maxExpandedBytes","previewRows","fields"],"title":"LoadRules","type":"object"},"Parameters":{"additionalProperties":false,"properties":{"pluginCode":{"const":"LOAD_BILL_RECOGNITION","title":"Plugincode","type":"string"},"load":{"$ref":"#/$defs/LoadRules"},"bill":{"$ref":"#/$defs/BillRules"},"ai":{"$ref":"#/$defs/AiRules"}},"required":["pluginCode","load","bill","ai"],"title":"Parameters","type":"object"},"SourceRef":{"additionalProperties":false,"properties":{"sourceId":{"title":"Sourceid","type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"sourceTypeCode":{"pattern":"^[A-Z][A-Z0-9_]{1,63}$","title":"Sourcetypecode","type":"string"},"locator":{"minLength":1,"pattern":"\\S","title":"Locator","type":"string"},"version":{"anyOf":[{"minLength":1,"pattern":"\\S","type":"string"},{"type":"null"}],"default":null,"title":"Version"},"sha256":{"anyOf":[{"pattern":"^[0-9a-f]{64}$","type":"string"},{"type":"null"}],"default":null,"title":"Sha256"}},"required":["sourceId","sourceTypeCode","locator"],"title":"SourceRef","type":"object"},"Configuration":{"additionalProperties":false,"properties":{"category":{"const":"DATA_RECOGNITION_PLUGIN","title":"Category","type":"string"},"countryCode":{"pattern":"^[A-Z]{2}$","title":"Countrycode","type":"string"},"presetKey":{"const":"LOAD_BILL_RECOGNITION","title":"Presetkey","type":"string"},"name":{"maxLength":1000,"minLength":1,"pattern":"\\S","title":"Name","type":"string"},"projectTypes":{"items":{"enum":["RESIDENTIAL","COMMERCIAL_INDUSTRIAL","UTILITY_SCALE"],"type":"string"},"maxItems":3,"minItems":3,"title":"Projecttypes","type":"array","uniqueItems":true},"contractVersion":{"const":"1.0.0","title":"Contractversion","type":"string"},"methodVersion":{"const":"DATA_RECOGNITION_V1","title":"Methodversion","type":"string"},"sourceRefs":{"items":{"$ref":"#/$defs/SourceRef"},"maxItems":100,"title":"Sourcerefs","type":"array"},"parameters":{"$ref":"#/$defs/Parameters"}},"required":["category","countryCode","presetKey","name","projectTypes","contractVersion","methodVersion","sourceRefs","parameters"],"title":"Configuration","type":"object"},"PluginReference":{"additionalProperties":false,"properties":{"objectId":{"title":"Objectid","type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"releaseId":{"title":"Releaseid","type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"version":{"maximum":9007199254740991,"minimum":1,"title":"Version","type":"integer"},"countryCode":{"pattern":"^[A-Z]{2}$","title":"Countrycode","type":"string"},"presetKey":{"const":"LOAD_BILL_RECOGNITION","title":"Presetkey","type":"string"},"contractVersion":{"const":"1.0.0","title":"Contractversion","type":"string"},"methodVersion":{"const":"DATA_RECOGNITION_V1","title":"Methodversion","type":"string"},"contentSha256":{"pattern":"^[a-f0-9]{64}$","title":"Contentsha256","type":"string"}},"required":["objectId","releaseId","version","countryCode","presetKey","contractVersion","methodVersion","contentSha256"],"title":"PluginReference","type":"object"},"BusinessPeriod":{"additionalProperties":false,"properties":{"start":{"pattern":"^\\d{4}-\\d{2}-\\d{2}$","title":"Start","type":"string"},"endExclusive":{"pattern":"^\\d{4}-\\d{2}-\\d{2}$","title":"Endexclusive","type":"string"}},"required":["start","endExclusive"],"title":"BusinessPeriod","type":"object"},"ImportSource":{"additionalProperties":false,"properties":{"kind":{"enum":["FILE","MANUAL"],"title":"Kind","type":"string"},"fileName":{"anyOf":[{"maxLength":500,"minLength":1,"type":"string"},{"type":"null"}],"title":"Filename"},"fileSha256":{"anyOf":[{"pattern":"^[a-f0-9]{64}$","type":"string"},{"type":"null"}],"title":"Filesha256"},"sheetName":{"anyOf":[{"maxLength":1000,"minLength":1,"type":"string"},{"type":"null"}],"title":"Sheetname"},"settings":{"anyOf":[{"$ref":"#/$defs/LoadSettings"},{"type":"null"}]}},"required":["kind","fileName","fileSha256","sheetName","settings"],"title":"ImportSource","type":"object"},"LoadSettings":{"additionalProperties":false,"properties":{"dataType":{"enum":["CUMULATIVE","POWER","ENERGY"],"title":"Datatype","type":"string"},"unit":{"enum":["kWh","kW","MWh"],"title":"Unit","type":"string"},"minutes":{"enum":[15,30,60],"title":"Minutes","type":"integer"},"multiplier":{"pattern":"^(?:0|[1-9][0-9]{0,29})(?:\\.[0-9]{1,24})?$","title":"Multiplier","type":"string"},"format":{"enum":["WIDE","LONG"],"title":"Format","type":"string"},"headerRow":{"maximum":99999,"minimum":0,"title":"Headerrow","type":"integer"},"roles":{"items":{"enum":["IGNORE","DATETIME","DATE","TIME","DATA"],"type":"string"},"maxItems":128,"minItems":2,"title":"Roles","type":"array"},"period":{"$ref":"#/$defs/BusinessPeriod"}},"required":["dataType","unit","minutes","multiplier","format","headerRow","roles","period"],"title":"LoadSettings","type":"object"},"ImportReceipt":{"additionalProperties":false,"properties":{"schemaVersion":{"const":1,"title":"Schemaversion","type":"integer"},"capability":{"enum":["LOAD","BILL"],"title":"Capability","type":"string"},"reference":{"$ref":"#/$defs/PluginReference"},"method":{"enum":["LOAD_IMPORT_HOURLY_V1","BILL_ENTRY_NORMALIZATION_V1"],"title":"Method","type":"string"},"appliedAt":{"pattern":"^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$","title":"Appliedat","type":"string"},"source":{"$ref":"#/$defs/ImportSource"},"outputSha256":{"pattern":"^[a-f0-9]{64}$","title":"Outputsha256","type":"string"}},"required":["schemaVersion","capability","reference","method","appliedAt","source","outputSha256"],"title":"ImportReceipt","type":"object"},"CandidateField":{"additionalProperties":false,"properties":{"path":{"maxLength":300,"minLength":1,"title":"Path","type":"string"},"value":{"anyOf":[{"type":"string"},{"type":"null"}],"title":"Value"},"unit":{"anyOf":[{"maxLength":1000,"minLength":1,"pattern":"\\S","type":"string"},{"type":"null"}],"title":"Unit"},"sourceLocator":{"anyOf":[{"maxLength":1000,"minLength":1,"pattern":"\\S","type":"string"},{"type":"null"}],"title":"Sourcelocator"},"status":{"enum":["CANDIDATE","MISSING","CONFLICT"],"title":"Status","type":"string"}},"required":["path","value","unit","sourceLocator","status"],"title":"CandidateField","type":"object"},"AiCandidate":{"additionalProperties":false,"properties":{"contractVersion":{"const":"1.0.0","title":"Contractversion","type":"string"},"capability":{"enum":["LOAD","BILL"],"title":"Capability","type":"string"},"fields":{"items":{"$ref":"#/$defs/CandidateField"},"maxItems":200000,"title":"Fields","type":"array"},"confirmed":{"const":false,"title":"Confirmed","type":"boolean"}},"required":["contractVersion","capability","fields","confirmed"],"title":"AiCandidate","type":"object"}},"$ref":"#/$defs/Configuration"}$schema$::jsonb; l jsonb; b jsonb; a jsonb;
BEGIN
 IF NOT public.data_recognition_schema_valid(v,root,root) THEN RETURN false; END IF;
 l:=v#>'{parameters,load}';b:=v#>'{parameters,bill}';a:=v#>'{parameters,ai}';
 IF NOT (l->'inputTypes') @> jsonb_build_array(l->'defaultType') OR NOT (l->'formats') @> jsonb_build_array(l->'defaultFormat') OR NOT (l->'intervals') @> jsonb_build_array(l->'defaultInterval')
  OR (SELECT count(DISTINCT x->>'key') FROM jsonb_array_elements(l->'fields') x)<>4
  OR (SELECT count(DISTINCT x->>'key') FROM jsonb_array_elements(b->'fields') x)<>10
  OR (a#>>'{stages,0,role}') IS DISTINCT FROM 'VISION' OR (a#>>'{stages,0,provider}') IS DISTINCT FROM 'QWEN'
  OR (a#>>'{stages,1,role}') IS DISTINCT FROM 'STRUCTURE' OR (a#>>'{stages,1,provider}') IS DISTINCT FROM 'DEEPSEEK'
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(l->'fields') f CROSS JOIN LATERAL jsonb_array_elements_text(f->'aliases') alias
     GROUP BY lower(replace(btrim(alias),' ','')) HAVING count(DISTINCT f->>'key')>1)
  THEN RETURN false; END IF;
 IF complete AND jsonb_array_length(v->'sourceRefs')=0 THEN RETURN false; END IF;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
ALTER FUNCTION public.simulation_preset_valid(jsonb,boolean) RENAME TO simulation_preset_valid_v090;
CREATE FUNCTION public.simulation_preset_valid(v jsonb,complete boolean) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF v->>'category'='DATA_RECOGNITION_PLUGIN' THEN RETURN public.data_recognition_valid(v,complete); END IF;
 RETURN public.simulation_preset_valid_v090(v,complete);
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
 IF category IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN') AND current_user<>'yhcpower_app' THEN
  RAISE EXCEPTION 'SIMULATION_PRESET_OWNER_REQUIRED';
 END IF;
 RETURN COALESCE(NEW,OLD);
END $$;
CREATE FUNCTION public.data_recognition_write(action text,c text,expected bigint,configuration jsonb,actor uuid,proof text,expected_release uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE state public.simulation_preset_key; id uuid; version integer; s jsonb; hash text; required_proof text;
BEGIN
 IF c IS NULL OR c !~ '^[A-Z]{2}$' OR expected IS NULL OR expected<0 OR expected>=9007199254740991 OR actor IS NULL THEN RAISE EXCEPTION 'DATA_RECOGNITION_INPUT_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('data-recognition:'||c,0));
 SELECT * INTO state FROM public.simulation_preset_key WHERE country_code=c AND category_code='DATA_RECOGNITION_PLUGIN' AND preset_key='LOAD_BILL_RECOGNITION' FOR UPDATE;
 IF state.removed_at IS NOT NULL THEN RAISE EXCEPTION 'DATA_RECOGNITION_REMOVED'; END IF;
 IF coalesce(state.revision,0)<>expected THEN RAISE EXCEPTION 'DATA_RECOGNITION_REVISION_CONFLICT'; END IF;
 IF action='save' THEN
  IF configuration IS NULL OR NOT public.data_recognition_valid(configuration,false) OR configuration->>'countryCode'<>c THEN RAISE EXCEPTION 'DATA_RECOGNITION_INPUT_INVALID'; END IF;
  IF state.object_id IS NULL THEN
   state.object_id:=gen_random_uuid();
   INSERT INTO public.catalog_object(object_id,category_code,scope_type,owner_oem_id,created_at,created_by) VALUES(state.object_id,'DATA_RECOGNITION_PLUGIN','GLOBAL',NULL,now(),actor);
   INSERT INTO public.simulation_preset_key(object_id,country_code,category_code,preset_key,revision) VALUES(state.object_id,c,'DATA_RECOGNITION_PLUGIN','LOAD_BILL_RECOGNITION',0);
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
  IF state.draft_release_id IS NULL THEN RAISE EXCEPTION 'DATA_RECOGNITION_DRAFT_MISSING'; END IF;
  SELECT v.configuration,v.content_sha256 INTO configuration,hash FROM public.simulation_preset_value v WHERE v.release_id=state.draft_release_id;
  IF NOT public.data_recognition_valid(configuration,true) THEN RAISE EXCEPTION 'DATA_RECOGNITION_INCOMPLETE'; END IF;
  required_proof:=encode(sha256(convert_to(public.simulation_preset_canonical(jsonb_build_object('revision',expected,'contentSha256',hash,'contractVersion','1.0.0')),'UTF8')),'hex');
  IF proof IS DISTINCT FROM required_proof THEN RAISE EXCEPTION 'DATA_RECOGNITION_VALIDATION_CONFLICT'; END IF;
  IF state.current_release_id IS NOT NULL THEN UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=state.current_release_id AND status='PUBLISHED'; END IF;
  UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),published_by=actor WHERE release_id=state.draft_release_id;
  UPDATE public.simulation_preset_key SET current_release_id=state.draft_release_id,draft_release_id=NULL,stopped=false,revision=expected+1 WHERE object_id=state.object_id;
 ELSIF action IN ('stop','remove') THEN
  IF state.object_id IS NULL THEN RAISE EXCEPTION 'DATA_RECOGNITION_NOT_FOUND'; END IF;
  IF state.current_release_id IS DISTINCT FROM expected_release THEN RAISE EXCEPTION 'DATA_RECOGNITION_RELEASE_CONFLICT'; END IF;
  IF action='stop' AND (state.current_release_id IS NULL OR state.stopped) THEN RAISE EXCEPTION 'DATA_RECOGNITION_NOT_PUBLISHED'; END IF;
  UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=state.current_release_id AND status='PUBLISHED';
  UPDATE public.simulation_preset_key SET stopped=true,removed_at=CASE WHEN action='remove' THEN now() ELSE NULL END,revision=expected+1 WHERE object_id=state.object_id;
 ELSE RAISE EXCEPTION 'DATA_RECOGNITION_INPUT_INVALID'; END IF;
 RETURN public.simulation_preset_state(c,'DATA_RECOGNITION_PLUGIN','LOAD_BILL_RECOGNITION');
END $$;
ALTER FUNCTION public.data_recognition_schema_valid(jsonb,jsonb,jsonb) OWNER TO yhcpower_app;
ALTER FUNCTION public.data_recognition_valid(jsonb,boolean) OWNER TO yhcpower_app;
ALTER FUNCTION public.simulation_preset_valid(jsonb,boolean) OWNER TO yhcpower_app;
ALTER FUNCTION public.data_recognition_write(text,text,bigint,jsonb,uuid,text,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.data_recognition_schema_valid(jsonb,jsonb,jsonb),public.data_recognition_valid(jsonb,boolean),public.simulation_preset_valid(jsonb,boolean),public.simulation_preset_valid_v090(jsonb,boolean),public.data_recognition_write(text,text,bigint,jsonb,uuid,text,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.data_recognition_write(text,text,bigint,jsonb,uuid,text,uuid) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000091_data_recognition_plugin');
COMMIT;
