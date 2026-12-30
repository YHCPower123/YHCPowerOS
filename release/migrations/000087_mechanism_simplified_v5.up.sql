BEGIN;
-- Category-local V5 compatibility. No business records, historical releases,
-- sources, projects, Run or Ledger are rewritten or deleted.
ALTER TABLE public.catalog_release DROP CONSTRAINT catalog_release_schema_version_check;
ALTER TABLE public.catalog_release ADD CONSTRAINT catalog_release_schema_version_check
 CHECK(schema_version IN ('1.0.0','2.0.0','3.0.0','4.0.0','5.0.0'));
CREATE FUNCTION public.mechanism_v5_category_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $guard$
BEGIN
 IF NEW.schema_version='5.0.0' AND NOT EXISTS(SELECT 1 FROM public.catalog_object o WHERE o.object_id=NEW.object_id AND o.category_code='MECHANISM_PRICE') THEN RAISE EXCEPTION 'MECHANISM_V5_CATEGORY_REQUIRED'; END IF;
 RETURN NEW;
END;
$guard$;
ALTER FUNCTION public.mechanism_v5_category_guard() OWNER TO yhcpower_app;
CREATE TRIGGER mechanism_v5_category_guard BEFORE INSERT OR UPDATE ON public.catalog_release
 FOR EACH ROW EXECUTE FUNCTION public.mechanism_v5_category_guard();

CREATE FUNCTION public.mechanism_price_simple_regions_valid(ids jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $regions$
 SELECT CASE WHEN jsonb_typeof(ids) IS DISTINCT FROM 'array' THEN false ELSE
  jsonb_array_length(ids) BETWEEN 1 AND 10000
  AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(ids) v WHERE jsonb_typeof(v)<>'string' OR (v#>>'{}')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  AND (SELECT count(*)=count(DISTINCT lower(v#>>'{}')) FROM jsonb_array_elements(ids) v)
 END;
$regions$;
ALTER FUNCTION public.mechanism_price_simple_regions_valid(jsonb) OWNER TO yhcpower_app;
ALTER TABLE public.mechanism_price DROP CONSTRAINT mechanism_price_allowed_fields;
ALTER TABLE public.mechanism_price ADD CONSTRAINT mechanism_price_allowed_fields
 CHECK(payload-ARRAY['countryCode','regionObjectId','displayName','modelCode','projectType','projectBatch','applicableCondition','effectiveFromMonth','effectiveToMonthExclusive','mechanismPriceCnyPerKwh','marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh','currency','taxIncluded','executionYears','executionStartRule','coalBenchmarkCnyPerKwh','applicability','applicableRegionObjectIds','notes']='{}'::jsonb);
ALTER TABLE public.mechanism_price ADD CONSTRAINT mechanism_price_simple_regions_fields
 CHECK(NOT payload ? 'applicableRegionObjectIds' OR public.mechanism_price_simple_regions_valid(payload->'applicableRegionObjectIds') IS TRUE);
CREATE OR REPLACE FUNCTION public.mechanism_price_payload_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r record; selected_id uuid; key text; value jsonb;
BEGIN
 selected_id:=CASE WHEN TG_OP='DELETE' THEN OLD.release_id ELSE NEW.release_id END;
 IF TG_OP='UPDATE' AND NEW.release_id<>OLD.release_id THEN RAISE EXCEPTION 'MECHANISM_IDENTITY_IMMUTABLE'; END IF;
 SELECT cr.*,co.category_code INTO r FROM public.catalog_release cr
   JOIN public.catalog_object co USING(object_id) WHERE cr.release_id=selected_id FOR UPDATE OF cr;
 IF r.status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'MECHANISM_PUBLISHED_IMMUTABLE'; END IF;
 IF r.schema_version NOT IN ('1.0.0','2.0.0','3.0.0','4.0.0','5.0.0') OR r.category_code<>'MECHANISM_PRICE' THEN RAISE EXCEPTION 'MECHANISM_SCHEMA_INVALID'; END IF;

 IF TG_OP<>'DELETE' AND r.schema_version='5.0.0' THEN
  IF NOT NEW.payload ?& ARRAY['countryCode','regionObjectId','displayName','modelCode','projectType','projectBatch','applicableCondition','effectiveFromMonth','effectiveToMonthExclusive','mechanismPriceCnyPerKwh','marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh','currency','taxIncluded','executionYears','executionStartRule','coalBenchmarkCnyPerKwh','applicableRegionObjectIds','notes'] OR NEW.payload-ARRAY['countryCode','regionObjectId','displayName','modelCode','projectType','projectBatch','applicableCondition','effectiveFromMonth','effectiveToMonthExclusive','mechanismPriceCnyPerKwh','marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh','currency','taxIncluded','executionYears','executionStartRule','coalBenchmarkCnyPerKwh','applicableRegionObjectIds','notes']<>'{}'::jsonb THEN RAISE EXCEPTION 'MECHANISM_V5_FIELDS_INVALID'; END IF;
  IF public.mechanism_price_simple_regions_valid(NEW.payload->'applicableRegionObjectIds') IS DISTINCT FROM true THEN RAISE EXCEPTION 'MECHANISM_V5_REGIONS_INVALID'; END IF;
  IF jsonb_typeof(NEW.payload->'displayName') IS DISTINCT FROM 'string' OR length(btrim(NEW.payload->>'displayName')) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'MECHANISM_V5_NAME_INVALID'; END IF;
  FOREACH key IN ARRAY ARRAY['projectBatch','applicableCondition','executionStartRule'] LOOP
   IF NEW.payload->key<>'null'::jsonb AND (jsonb_typeof(NEW.payload->key)<>'string' OR length(btrim(NEW.payload->>key)) NOT BETWEEN 1 AND 2000) THEN RAISE EXCEPTION 'MECHANISM_V5_TEXT_INVALID'; END IF;
  END LOOP;
  IF NEW.payload->'notes'<>'null'::jsonb AND (jsonb_typeof(NEW.payload->'notes')<>'string' OR length(NEW.payload->>'notes')>10000) THEN RAISE EXCEPTION 'MECHANISM_V5_NOTES_INVALID'; END IF;
  IF NEW.payload->'executionYears'<>'null'::jsonb AND (jsonb_typeof(NEW.payload->'executionYears')<>'number' OR (NEW.payload->>'executionYears')!~'^[0-9]{1,4}$' OR (NEW.payload->>'executionYears')::numeric NOT BETWEEN 1 AND 9999) THEN RAISE EXCEPTION 'MECHANISM_EXECUTION_YEARS_INVALID'; END IF;
  PERFORM ((NEW.payload->>'effectiveFromMonth')||'-01')::date;
  PERFORM ((NEW.payload->>'effectiveToMonthExclusive')||'-01')::date;
  FOREACH key IN ARRAY ARRAY['mechanismPriceCnyPerKwh','marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh','coalBenchmarkCnyPerKwh'] LOOP
   value:=NEW.payload->key;
   IF value<>'null'::jsonb THEN
    IF jsonb_typeof(value)<>'string' OR (NEW.payload->>key)!~'^-?[0-9]{1,30}(\.[0-9]{1,24})?$' THEN RAISE EXCEPTION 'MECHANISM_DECIMAL_INVALID'; END IF;
    IF key IN ('eligibleRatio','eligibleLimitKwh','coalBenchmarkCnyPerKwh') AND (NEW.payload->>key)::numeric<0 THEN RAISE EXCEPTION 'MECHANISM_AMOUNT_INVALID'; END IF;
    IF key='eligibleRatio' AND (NEW.payload->>key)::numeric>1 THEN RAISE EXCEPTION 'MECHANISM_RATIO_INVALID'; END IF;
   END IF;
  END LOOP;
  RETURN NEW;
 END IF;
 IF TG_OP<>'DELETE' AND NEW.payload ?| ARRAY['applicableRegionObjectIds','notes'] THEN RAISE EXCEPTION 'MECHANISM_LEGACY_FIELDS_INVALID'; END IF;

 IF TG_OP<>'DELETE' THEN
  IF r.schema_version<>'4.0.0' AND NEW.payload ? 'applicability' THEN RAISE EXCEPTION 'MECHANISM_LEGACY_FIELDS_INVALID'; END IF;
  IF r.schema_version='4.0.0' AND public.mechanism_price_applicability_valid(NEW.payload->'applicability') IS DISTINCT FROM true THEN RAISE EXCEPTION 'MECHANISM_APPLICABILITY_INVALID'; END IF;
  IF r.schema_version='1.0.0' AND NEW.payload-ARRAY['countryCode','regionObjectId','displayName','modelCode','projectType','projectBatch','applicableCondition','effectiveFromMonth','effectiveToMonthExclusive','mechanismPriceCnyPerKwh','marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh','currency','taxIncluded']<>'{}'::jsonb THEN RAISE EXCEPTION 'ESG_V1_FIELDS_INVALID'; END IF;
  IF r.schema_version='2.0.0' AND NEW.payload ? 'coalBenchmarkCnyPerKwh' THEN RAISE EXCEPTION 'MECHANISM_V2_FIELDS_INVALID'; END IF;
  IF r.schema_version IN ('2.0.0','3.0.0','4.0.0') THEN
   IF NOT NEW.payload ?& ARRAY['executionYears','executionStartRule'] THEN RAISE EXCEPTION 'ESG_V2_FIELDS_REQUIRED'; END IF;
   IF NEW.payload->'executionYears'<>'null'::jsonb AND (jsonb_typeof(NEW.payload->'executionYears')<>'number' OR (NEW.payload->>'executionYears')!~'^[0-9]+$' OR (NEW.payload->>'executionYears')::numeric NOT BETWEEN 1 AND 9999) THEN RAISE EXCEPTION 'MECHANISM_EXECUTION_YEARS_INVALID'; END IF;
   IF NEW.payload->'executionStartRule'<>'null'::jsonb AND (jsonb_typeof(NEW.payload->'executionStartRule')<>'string' OR length(btrim(NEW.payload->>'executionStartRule')) NOT BETWEEN 1 AND 2000) THEN RAISE EXCEPTION 'MECHANISM_EXECUTION_RULE_INVALID'; END IF;
  END IF;
  IF r.schema_version IN ('3.0.0','4.0.0') THEN
   IF NOT NEW.payload ? 'coalBenchmarkCnyPerKwh' THEN RAISE EXCEPTION 'MECHANISM_V3_FIELDS_REQUIRED'; END IF;
   value:=NEW.payload->'coalBenchmarkCnyPerKwh';
   IF value<>'null'::jsonb AND (jsonb_typeof(value)<>'string' OR (NEW.payload->>'coalBenchmarkCnyPerKwh')!~'^[0-9]{1,30}(\.[0-9]{1,24})?$') THEN RAISE EXCEPTION 'MECHANISM_COAL_REFERENCE_INVALID'; END IF;
  END IF;
  PERFORM ((NEW.payload->>'effectiveFromMonth')||'-01')::date;
  PERFORM ((NEW.payload->>'effectiveToMonthExclusive')||'-01')::date;
  FOREACH key IN ARRAY ARRAY['mechanismPriceCnyPerKwh','marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh'] LOOP
   value:=NEW.payload->key;
   IF value<>'null'::jsonb THEN
    IF jsonb_typeof(value)<>'string' OR (NEW.payload->>key)!~'^-?[0-9]{1,30}(\.[0-9]{1,24})?$' THEN RAISE EXCEPTION 'MECHANISM_DECIMAL_INVALID'; END IF;
    IF key IN ('eligibleRatio','eligibleLimitKwh') AND (NEW.payload->>key)::numeric<0 THEN RAISE EXCEPTION 'MECHANISM_AMOUNT_INVALID'; END IF;
    IF key='eligibleRatio' AND (NEW.payload->>key)::numeric>1 THEN RAISE EXCEPTION 'MECHANISM_RATIO_INVALID'; END IF;
   END IF;
  END LOOP;
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE OR REPLACE FUNCTION public.mechanism_price_publish_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE category text; p public.mechanism_price%ROWTYPE;
BEGIN
 SELECT category_code INTO category FROM public.catalog_object WHERE object_id=NEW.object_id;
 IF category<>'MECHANISM_PRICE' OR NEW.status<>'PUBLISHED' OR OLD.status<>'DRAFT' THEN RETURN NEW; END IF;
 SELECT * INTO p FROM public.mechanism_price WHERE release_id=NEW.release_id;
 IF NOT FOUND OR NEW.schema_version NOT IN ('1.0.0','2.0.0','3.0.0','4.0.0','5.0.0') THEN RAISE EXCEPTION 'MECHANISM_PAYLOAD_REQUIRED'; END IF;
 IF public.catalog_country_code_for_region(p.region_object_id) IS DISTINCT FROM p.country_code THEN RAISE EXCEPTION 'COUNTRY_SCOPE_CONFLICT'; END IF;
 RETURN NEW;
END;
$$;
INSERT INTO public.schema_migration(version) VALUES('000087_mechanism_simplified_v5');
COMMIT;
