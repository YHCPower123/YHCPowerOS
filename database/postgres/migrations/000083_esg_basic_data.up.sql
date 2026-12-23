BEGIN;
-- Only the exact legacy unknown-field check is replaced; all other checks remain.
DO $$ DECLARE c record; n int:=0; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='public.mechanism_price'::regclass AND contype='c' AND pg_get_constraintdef(oid) ~ 'payload[[:space:]]*-[[:space:]]*ARRAY' LOOP
  n:=n+1; IF n>1 THEN RAISE EXCEPTION 'ESG_UNEXPECTED_CONSTRAINTS'; END IF;
  EXECUTE format('ALTER TABLE public.mechanism_price DROP CONSTRAINT %I',c.conname);
 END LOOP;
 IF n<>1 THEN RAISE EXCEPTION 'ESG_LEGACY_CONSTRAINT_NOT_FOUND'; END IF;
END $$;
ALTER TABLE public.mechanism_price ADD CONSTRAINT mechanism_price_allowed_fields CHECK(payload-(ARRAY['countryCode','regionObjectId','displayName','modelCode','projectType','projectBatch','applicableCondition','effectiveFromMonth','effectiveToMonthExclusive','mechanismPriceCnyPerKwh','marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh','currency','taxIncluded']||ARRAY['executionYears','executionStartRule'])='{}'::jsonb);
CREATE OR REPLACE FUNCTION public.mechanism_price_payload_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r record; selected_id uuid; key text; value jsonb;
BEGIN
 selected_id:=CASE WHEN TG_OP='DELETE' THEN OLD.release_id ELSE NEW.release_id END;
 IF TG_OP='UPDATE' AND NEW.release_id<>OLD.release_id THEN RAISE EXCEPTION 'MECHANISM_IDENTITY_IMMUTABLE'; END IF;
 SELECT cr.*,co.category_code INTO r FROM public.catalog_release cr
   JOIN public.catalog_object co USING(object_id) WHERE cr.release_id=selected_id FOR UPDATE OF cr;
 IF r.status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'MECHANISM_PUBLISHED_IMMUTABLE'; END IF;
 IF r.schema_version NOT IN ('1.0.0','2.0.0') OR r.category_code<>'MECHANISM_PRICE' THEN RAISE EXCEPTION 'MECHANISM_SCHEMA_INVALID'; END IF;
 IF TG_OP<>'DELETE' THEN
  IF r.schema_version='1.0.0' AND NEW.payload-ARRAY['countryCode','regionObjectId','displayName','modelCode','projectType','projectBatch','applicableCondition','effectiveFromMonth','effectiveToMonthExclusive','mechanismPriceCnyPerKwh','marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh','currency','taxIncluded']<>'{}'::jsonb THEN RAISE EXCEPTION 'ESG_V1_FIELDS_INVALID'; END IF;
  IF r.schema_version='2.0.0' THEN
   IF NOT NEW.payload ?& ARRAY['executionYears','executionStartRule'] THEN RAISE EXCEPTION 'ESG_V2_FIELDS_REQUIRED'; END IF;
   IF NEW.payload->'executionYears'<>'null'::jsonb AND (jsonb_typeof(NEW.payload->'executionYears')<>'number' OR (NEW.payload->>'executionYears')!~'^[0-9]+$' OR (NEW.payload->>'executionYears')::numeric NOT BETWEEN 1 AND 9999) THEN RAISE EXCEPTION 'MECHANISM_EXECUTION_YEARS_INVALID'; END IF;
 IF NEW.payload->'executionStartRule'<>'null'::jsonb AND (jsonb_typeof(NEW.payload->'executionStartRule')<>'string' OR length(btrim(NEW.payload->>'executionStartRule')) NOT BETWEEN 1 AND 2000) THEN RAISE EXCEPTION 'MECHANISM_EXECUTION_RULE_INVALID'; END IF;
  END IF;
   PERFORM ((NEW.payload->>'effectiveFromMonth')||'-01')::date;
   PERFORM ((NEW.payload->>'effectiveToMonthExclusive')||'-01')::date;
   FOREACH key IN ARRAY ARRAY['mechanismPriceCnyPerKwh','marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh'] LOOP
     value:=NEW.payload->key;
     IF value<>'null'::jsonb THEN
       IF jsonb_typeof(value)<>'string' OR (NEW.payload->>key)!~'^-?[0-9]{1,30}(\.[0-9]{1,24})?$' THEN
         RAISE EXCEPTION 'MECHANISM_DECIMAL_INVALID';
       END IF;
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
 IF NOT FOUND OR NEW.schema_version NOT IN ('1.0.0','2.0.0') THEN RAISE EXCEPTION 'MECHANISM_PAYLOAD_REQUIRED'; END IF;
 IF public.catalog_country_code_for_region(p.region_object_id) IS DISTINCT FROM p.country_code THEN
   RAISE EXCEPTION 'COUNTRY_SCOPE_CONFLICT';
 END IF;
 RETURN NEW;
END;
$$;
-- Only the exact legacy unknown-field check is replaced; all other checks remain.
DO $$ DECLARE c record; n int:=0; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='public.province_carbon_reference'::regclass AND contype='c' AND pg_get_constraintdef(oid) ~ 'payload[[:space:]]*-[[:space:]]*ARRAY' LOOP
  n:=n+1; IF n>1 THEN RAISE EXCEPTION 'ESG_UNEXPECTED_CONSTRAINTS'; END IF;
  EXECUTE format('ALTER TABLE public.province_carbon_reference DROP CONSTRAINT %I',c.conname);
 END LOOP;
 IF n<>1 THEN RAISE EXCEPTION 'ESG_LEGACY_CONSTRAINT_NOT_FOUND'; END IF;
END $$;
ALTER TABLE public.province_carbon_reference ADD CONSTRAINT province_carbon_allowed_fields CHECK(payload-(ARRAY['countryCode','regionObjectId','displayName','effectiveFromMonth','effectiveToMonthExclusive','emissionFactorKgCo2PerKwh','priceCnyPerTonne','factorSource','priceSource','factorUnit','priceUnit']||ARRAY['factorYear','priceSourceMode'])='{}'::jsonb);
CREATE OR REPLACE FUNCTION public.province_carbon_payload_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r record; selected_id uuid; key text; source_key text; value jsonb;
BEGIN
 selected_id:=CASE WHEN TG_OP='DELETE' THEN OLD.release_id ELSE NEW.release_id END;
 IF TG_OP='UPDATE' AND NEW.release_id<>OLD.release_id THEN RAISE EXCEPTION 'CARBON_IDENTITY_IMMUTABLE'; END IF;
 SELECT cr.*,co.category_code INTO r FROM public.catalog_release cr JOIN public.catalog_object co USING(object_id)
 WHERE cr.release_id=selected_id FOR UPDATE OF cr;
 IF r.status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'CARBON_PUBLISHED_IMMUTABLE'; END IF;
 IF r.schema_version NOT IN ('1.0.0','2.0.0') OR r.category_code<>'PROVINCE_CARBON_REFERENCE' THEN RAISE EXCEPTION 'CARBON_SCHEMA_INVALID'; END IF;
 IF TG_OP<>'DELETE' THEN
  IF r.schema_version='1.0.0' AND NEW.payload-ARRAY['countryCode','regionObjectId','displayName','effectiveFromMonth','effectiveToMonthExclusive','emissionFactorKgCo2PerKwh','priceCnyPerTonne','factorSource','priceSource','factorUnit','priceUnit']<>'{}'::jsonb THEN RAISE EXCEPTION 'ESG_V1_FIELDS_INVALID'; END IF;
  IF r.schema_version='2.0.0' THEN
   IF NOT NEW.payload ?& ARRAY['factorYear','priceSourceMode'] THEN RAISE EXCEPTION 'ESG_V2_FIELDS_REQUIRED'; END IF;
   IF NEW.payload->'factorYear'<>'null'::jsonb AND (jsonb_typeof(NEW.payload->'factorYear')<>'number' OR (NEW.payload->>'factorYear')!~'^[0-9]+$' OR (NEW.payload->>'factorYear')::numeric NOT BETWEEN 1900 AND 9999) THEN RAISE EXCEPTION 'CARBON_FACTOR_YEAR_INVALID'; END IF;
 IF NEW.payload->>'priceSourceMode' IS NULL OR NEW.payload->>'priceSourceMode' NOT IN ('RECORD_VALUE','NATIONAL_CEA_MONTHLY') THEN RAISE EXCEPTION 'CARBON_PRICE_MODE_INVALID'; END IF;
 IF NEW.payload->>'priceSourceMode'='NATIONAL_CEA_MONTHLY' AND NEW.payload->'priceCnyPerTonne'<>'null'::jsonb THEN RAISE EXCEPTION 'CARBON_CEA_NOT_COPIED'; END IF;
  END IF;
  PERFORM ((NEW.payload->>'effectiveFromMonth')||'-01')::date;
  PERFORM ((NEW.payload->>'effectiveToMonthExclusive')||'-01')::date;
  FOREACH key IN ARRAY ARRAY['emissionFactorKgCo2PerKwh','priceCnyPerTonne'] LOOP
   value:=NEW.payload->key;
   source_key:=CASE WHEN key='emissionFactorKgCo2PerKwh' THEN 'factorSource' ELSE 'priceSource' END;
   IF value<>'null'::jsonb THEN
    IF jsonb_typeof(value)<>'string' OR (NEW.payload->>key)!~'^[0-9]{1,30}(\.[0-9]{1,24})?$' THEN RAISE EXCEPTION 'CARBON_DECIMAL_INVALID'; END IF;
    IF jsonb_typeof(NEW.payload->source_key) IS DISTINCT FROM 'string' OR length(btrim(NEW.payload->>source_key)) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'CARBON_SOURCE_REQUIRED'; END IF;
   END IF;
   IF NEW.payload->source_key<>'null'::jsonb AND (jsonb_typeof(NEW.payload->source_key)<>'string' OR length(btrim(NEW.payload->>source_key)) NOT BETWEEN 1 AND 2000) THEN RAISE EXCEPTION 'CARBON_SOURCE_INVALID'; END IF;
  END LOOP;
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE OR REPLACE FUNCTION public.province_carbon_publish_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE category text; p public.province_carbon_reference%ROWTYPE;
BEGIN
 SELECT category_code INTO category FROM public.catalog_object WHERE object_id=NEW.object_id;
 IF category<>'PROVINCE_CARBON_REFERENCE' OR NEW.status<>'PUBLISHED' OR OLD.status<>'DRAFT' THEN RETURN NEW; END IF;
 SELECT * INTO p FROM public.province_carbon_reference WHERE release_id=NEW.release_id;
 IF NOT FOUND OR NEW.schema_version NOT IN ('1.0.0','2.0.0') THEN RAISE EXCEPTION 'CARBON_PAYLOAD_REQUIRED'; END IF;
 IF public.catalog_country_code_for_region(p.region_object_id) IS DISTINCT FROM p.country_code THEN RAISE EXCEPTION 'COUNTRY_SCOPE_CONFLICT'; END IF;
 RETURN NEW;
END $$;
CREATE TABLE public.esg_market_reference (
 release_id uuid PRIMARY KEY REFERENCES public.catalog_release(release_id),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
 country_code text GENERATED ALWAYS AS (payload->>'countryCode') STORED NOT NULL,
 region_object_id uuid GENERATED ALWAYS AS ((payload->>'regionObjectId')::uuid) STORED,
 reference_kind text GENERATED ALWAYS AS (payload->>'referenceKind') STORED NOT NULL,
 reference_month text GENERATED ALWAYS AS (payload->>'referenceMonth') STORED NOT NULL,
 model_code text GENERATED ALWAYS AS (payload->>'modelCode') STORED,
 CHECK(country_code ~ '^[A-Z]{2}$'),
 CHECK(reference_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 CHECK(payload ?& ARRAY['countryCode','regionObjectId','displayName','referenceKind','referenceMonth','modelCode','marketName','price','unit','taxIncluded','priceBasis']),
 CHECK(payload-ARRAY['countryCode','regionObjectId','displayName','referenceKind','referenceMonth','modelCode','marketName','price','unit','taxIncluded','priceBasis']='{}'::jsonb),
 CHECK((jsonb_typeof(payload->'displayName')='string' AND length(btrim(payload->>'displayName')) BETWEEN 1 AND 2000) IS TRUE),
 CHECK((jsonb_typeof(payload->'marketName')='string' AND length(btrim(payload->>'marketName')) BETWEEN 1 AND 2000) IS TRUE),
 CHECK(jsonb_typeof(payload->'taxIncluded') IN ('boolean','null')),
 CHECK(((reference_kind='CARBON_CEA' AND country_code='CN' AND region_object_id IS NULL AND model_code IS NULL AND payload->>'unit'='CNY/tCO2' AND payload->>'priceBasis'='TURNOVER_VOLUME') OR
 (reference_kind='EXPORT_POWER' AND region_object_id IS NOT NULL AND model_code IN ('PV','WIND') AND payload->>'unit'='CNY/kWh' AND payload->>'priceBasis'='OFFICIAL_PUBLISHED_AVERAGE')) IS TRUE)
);
CREATE INDEX esg_market_reference_lookup_idx ON public.esg_market_reference(country_code,region_object_id,reference_kind,reference_month,model_code);
ALTER TABLE public.esg_market_reference OWNER TO yhcpower_app;
REVOKE ALL ON public.esg_market_reference FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.esg_market_reference TO yhcpower_runtime;
CREATE FUNCTION public.esg_market_payload_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r record; selected_id uuid;
BEGIN
 selected_id:=CASE WHEN TG_OP='DELETE' THEN OLD.release_id ELSE NEW.release_id END;
 IF TG_OP='UPDATE' AND NEW.release_id<>OLD.release_id THEN RAISE EXCEPTION 'ESG_IDENTITY_IMMUTABLE'; END IF;
 SELECT cr.*,co.category_code INTO r FROM public.catalog_release cr JOIN public.catalog_object co USING(object_id) WHERE cr.release_id=selected_id FOR UPDATE OF cr;
 IF r.status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'ESG_PUBLISHED_IMMUTABLE'; END IF;
 IF r.schema_version<>'1.0.0' OR r.category_code<>'ESG_MARKET_REFERENCE' THEN RAISE EXCEPTION 'ESG_SCHEMA_INVALID'; END IF;
 IF TG_OP<>'DELETE' THEN
  PERFORM ((NEW.payload->>'referenceMonth')||'-01')::date;
  IF NEW.payload->'price'<>'null'::jsonb AND (jsonb_typeof(NEW.payload->'price')<>'string' OR (NEW.payload->>'price')!~'^-?[0-9]{1,30}(\.[0-9]{1,24})?$') THEN RAISE EXCEPTION 'ESG_PRICE_INVALID'; END IF;
  IF NEW.payload->>'referenceKind'='CARBON_CEA' AND (NEW.payload->>'price')::numeric<0 THEN RAISE EXCEPTION 'ESG_CEA_PRICE_INVALID'; END IF;
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
ALTER FUNCTION public.esg_market_payload_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.esg_market_payload_guard() FROM PUBLIC;
CREATE TRIGGER esg_market_payload_guard BEFORE INSERT OR UPDATE OR DELETE ON public.esg_market_reference FOR EACH ROW EXECUTE FUNCTION public.esg_market_payload_guard();
CREATE FUNCTION public.esg_market_publish_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE category text; p public.esg_market_reference%ROWTYPE;
BEGIN
 SELECT category_code INTO category FROM public.catalog_object WHERE object_id=NEW.object_id;
 IF category<>'ESG_MARKET_REFERENCE' OR NEW.status<>'PUBLISHED' OR OLD.status<>'DRAFT' THEN RETURN NEW; END IF;
 SELECT * INTO p FROM public.esg_market_reference WHERE release_id=NEW.release_id;
 IF NOT FOUND OR NEW.schema_version<>'1.0.0' THEN RAISE EXCEPTION 'ESG_PAYLOAD_REQUIRED'; END IF;
 IF p.region_object_id IS NOT NULL AND public.catalog_country_code_for_region(p.region_object_id) IS DISTINCT FROM p.country_code THEN RAISE EXCEPTION 'COUNTRY_SCOPE_CONFLICT'; END IF;
 RETURN NEW;
END $$;
ALTER FUNCTION public.esg_market_publish_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.esg_market_publish_guard() FROM PUBLIC;
CREATE TRIGGER esg_market_publish_guard BEFORE UPDATE ON public.catalog_release FOR EACH ROW EXECUTE FUNCTION public.esg_market_publish_guard();
INSERT INTO public.schema_migration(version) VALUES('000083_esg_basic_data');
COMMIT;

