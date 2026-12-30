BEGIN;
-- CHG-PV-EXPORT-SPLIT-20261020. No business rows are updated by this migration.
-- V1-V3 retain their existing payload guard; V4 adds strict applicability only.
CREATE FUNCTION public.mechanism_price_applicability_valid(a jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $valid$
DECLARE k text; item jsonb; ys text; ye text;
BEGIN
 IF jsonb_typeof(a) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 IF NOT a ?& ARRAY['regionObjectIds','priceAreaObjectIds','policyYearFrom','policyYearTo','installationScope','competitionCategory']
    OR a-ARRAY['regionObjectIds','priceAreaObjectIds','policyYearFrom','policyYearTo','installationScope','competitionCategory']<>'{}'::jsonb THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['regionObjectIds','priceAreaObjectIds'] LOOP
  IF jsonb_typeof(a->k) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(a->k)>(CASE WHEN k='regionObjectIds' THEN 10000 ELSE 100 END)
     OR (k='regionObjectIds' AND jsonb_array_length(a->k)=0) THEN RETURN false; END IF;
  IF (SELECT count(*)<>count(DISTINCT value) FROM jsonb_array_elements(a->k)) THEN RETURN false; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(a->k) LOOP
   IF jsonb_typeof(item) IS DISTINCT FROM 'string' OR (item#>>'{}')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
  END LOOP;
 END LOOP;
 IF a->'policyYearFrom'='null'::jsonb AND a->'policyYearTo'='null'::jsonb THEN NULL;
 ELSE
  ys:=a->>'policyYearFrom'; ye:=a->>'policyYearTo';
  IF jsonb_typeof(a->'policyYearFrom') IS DISTINCT FROM 'number' OR jsonb_typeof(a->'policyYearTo') IS DISTINCT FROM 'number'
     OR ys!~'^[0-9]{1,4}$' OR ye!~'^[0-9]{1,4}$' THEN RETURN false; END IF;
  IF ys::int<1 OR ye::int<ys::int OR ye::int>9999 THEN RETURN false; END IF;
 END IF;
 IF jsonb_typeof(a->'installationScope') IS DISTINCT FROM 'string' OR a->>'installationScope' NOT IN ('ANY','ONSHORE','OFFSHORE')
    OR jsonb_typeof(a->'competitionCategory') IS DISTINCT FROM 'string' OR a->>'competitionCategory' NOT IN ('ANY','INDEPENDENT','UNIFIED') THEN RETURN false; END IF;
 RETURN true;
END;
$valid$;

-- Replace this one known field whitelist, not any other constraint.
ALTER TABLE public.mechanism_price DROP CONSTRAINT mechanism_price_allowed_fields;
ALTER TABLE public.mechanism_price ADD CONSTRAINT mechanism_price_allowed_fields
 CHECK(payload-ARRAY['countryCode','regionObjectId','displayName','modelCode','projectType','projectBatch','applicableCondition','effectiveFromMonth','effectiveToMonthExclusive','mechanismPriceCnyPerKwh','marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh','currency','taxIncluded','executionYears','executionStartRule','coalBenchmarkCnyPerKwh','applicability']='{}'::jsonb);
ALTER TABLE public.mechanism_price ADD CONSTRAINT mechanism_price_applicability_fields
 CHECK(NOT payload ? 'applicability' OR public.mechanism_price_applicability_valid(payload->'applicability') IS TRUE);

CREATE OR REPLACE FUNCTION public.mechanism_price_payload_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r record; selected_id uuid; key text; value jsonb;
BEGIN
 selected_id:=CASE WHEN TG_OP='DELETE' THEN OLD.release_id ELSE NEW.release_id END;
 IF TG_OP='UPDATE' AND NEW.release_id<>OLD.release_id THEN RAISE EXCEPTION 'MECHANISM_IDENTITY_IMMUTABLE'; END IF;
 SELECT cr.*,co.category_code INTO r FROM public.catalog_release cr
   JOIN public.catalog_object co USING(object_id) WHERE cr.release_id=selected_id FOR UPDATE OF cr;
 IF r.status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'MECHANISM_PUBLISHED_IMMUTABLE'; END IF;
 IF r.schema_version NOT IN ('1.0.0','2.0.0','3.0.0','4.0.0') OR r.category_code<>'MECHANISM_PRICE' THEN RAISE EXCEPTION 'MECHANISM_SCHEMA_INVALID'; END IF;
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
 IF NOT FOUND OR NEW.schema_version NOT IN ('1.0.0','2.0.0','3.0.0','4.0.0') THEN RAISE EXCEPTION 'MECHANISM_PAYLOAD_REQUIRED'; END IF;
 IF public.catalog_country_code_for_region(p.region_object_id) IS DISTINCT FROM p.country_code THEN RAISE EXCEPTION 'COUNTRY_SCOPE_CONFLICT'; END IF;
 RETURN NEW;
END;
$$;
INSERT INTO public.schema_migration(version) VALUES('000086_mechanism_applicability_v4');
COMMIT;
