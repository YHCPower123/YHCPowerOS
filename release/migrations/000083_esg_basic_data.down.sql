BEGIN;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.esg_market_reference) OR EXISTS(SELECT 1 FROM public.catalog_release r JOIN public.catalog_object o USING(object_id) WHERE o.category_code IN ('MECHANISM_PRICE','PROVINCE_CARBON_REFERENCE','ESG_MARKET_REFERENCE') AND (r.schema_version='2.0.0' OR o.category_code='ESG_MARKET_REFERENCE')) THEN RAISE EXCEPTION 'ESG_ROLLBACK_HAS_DATA'; END IF; END $$;
ALTER TABLE public.mechanism_price DROP CONSTRAINT mechanism_price_allowed_fields;
ALTER TABLE public.mechanism_price ADD CONSTRAINT mechanism_price_allowed_fields CHECK(payload-ARRAY['countryCode','regionObjectId','displayName','modelCode','projectType','projectBatch','applicableCondition','effectiveFromMonth','effectiveToMonthExclusive','mechanismPriceCnyPerKwh','marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh','currency','taxIncluded']='{}'::jsonb);
CREATE OR REPLACE FUNCTION public.mechanism_price_payload_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r record; selected_id uuid; key text; value jsonb;
BEGIN
 selected_id:=CASE WHEN TG_OP='DELETE' THEN OLD.release_id ELSE NEW.release_id END;
 IF TG_OP='UPDATE' AND NEW.release_id<>OLD.release_id THEN RAISE EXCEPTION 'MECHANISM_IDENTITY_IMMUTABLE'; END IF;
 SELECT cr.*,co.category_code INTO r FROM public.catalog_release cr
   JOIN public.catalog_object co USING(object_id) WHERE cr.release_id=selected_id FOR UPDATE OF cr;
 IF r.status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'MECHANISM_PUBLISHED_IMMUTABLE'; END IF;
 IF r.schema_version<>'1.0.0' OR r.category_code<>'MECHANISM_PRICE' THEN RAISE EXCEPTION 'MECHANISM_SCHEMA_INVALID'; END IF;
 IF TG_OP<>'DELETE' THEN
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
 IF NOT FOUND OR NEW.schema_version<>'1.0.0' THEN RAISE EXCEPTION 'MECHANISM_PAYLOAD_REQUIRED'; END IF;
 IF public.catalog_country_code_for_region(p.region_object_id) IS DISTINCT FROM p.country_code THEN
   RAISE EXCEPTION 'COUNTRY_SCOPE_CONFLICT';
 END IF;
 RETURN NEW;
END;
$$;
ALTER TABLE public.province_carbon_reference DROP CONSTRAINT province_carbon_allowed_fields;
ALTER TABLE public.province_carbon_reference ADD CONSTRAINT province_carbon_allowed_fields CHECK(payload-ARRAY['countryCode','regionObjectId','displayName','effectiveFromMonth','effectiveToMonthExclusive','emissionFactorKgCo2PerKwh','priceCnyPerTonne','factorSource','priceSource','factorUnit','priceUnit']='{}'::jsonb);
CREATE OR REPLACE FUNCTION public.province_carbon_payload_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r record; selected_id uuid; key text; source_key text; value jsonb;
BEGIN
 selected_id:=CASE WHEN TG_OP='DELETE' THEN OLD.release_id ELSE NEW.release_id END;
 IF TG_OP='UPDATE' AND NEW.release_id<>OLD.release_id THEN RAISE EXCEPTION 'CARBON_IDENTITY_IMMUTABLE'; END IF;
 SELECT cr.*,co.category_code INTO r FROM public.catalog_release cr JOIN public.catalog_object co USING(object_id)
 WHERE cr.release_id=selected_id FOR UPDATE OF cr;
 IF r.status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'CARBON_PUBLISHED_IMMUTABLE'; END IF;
 IF r.schema_version<>'1.0.0' OR r.category_code<>'PROVINCE_CARBON_REFERENCE' THEN RAISE EXCEPTION 'CARBON_SCHEMA_INVALID'; END IF;
 IF TG_OP<>'DELETE' THEN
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
 IF NOT FOUND OR NEW.schema_version<>'1.0.0' THEN RAISE EXCEPTION 'CARBON_PAYLOAD_REQUIRED'; END IF;
 IF public.catalog_country_code_for_region(p.region_object_id) IS DISTINCT FROM p.country_code THEN RAISE EXCEPTION 'COUNTRY_SCOPE_CONFLICT'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER esg_market_publish_guard ON public.catalog_release;
DROP FUNCTION public.esg_market_publish_guard();
DROP TABLE public.esg_market_reference;
DROP FUNCTION public.esg_market_payload_guard();
DELETE FROM public.schema_migration WHERE version='000083_esg_basic_data';
COMMIT;

