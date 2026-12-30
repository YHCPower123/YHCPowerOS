BEGIN;
CREATE TABLE public.province_carbon_reference (
 release_id uuid PRIMARY KEY REFERENCES public.catalog_release(release_id),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
 country_code text GENERATED ALWAYS AS (payload->>'countryCode') STORED NOT NULL,
 region_object_id uuid GENERATED ALWAYS AS ((payload->>'regionObjectId')::uuid) STORED NOT NULL,
 effective_from text GENERATED ALWAYS AS (payload->>'effectiveFromMonth') STORED NOT NULL,
 effective_to text GENERATED ALWAYS AS (payload->>'effectiveToMonthExclusive') STORED,
 CHECK(country_code ~ '^[A-Z]{2}$'),
 CHECK(effective_from ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 CHECK(effective_to IS NULL OR (effective_to ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND effective_to>effective_from)),
 CHECK((payload->>'factorUnit'='kgCO2/kWh' AND payload->>'priceUnit'='CNY/tCO2') IS TRUE),
 CHECK((jsonb_typeof(payload->'displayName')='string' AND length(btrim(payload->>'displayName')) BETWEEN 1 AND 2000) IS TRUE),
 CHECK(payload ?& ARRAY['countryCode','regionObjectId','displayName','effectiveFromMonth','effectiveToMonthExclusive',
  'emissionFactorKgCo2PerKwh','priceCnyPerTonne','factorSource','priceSource','factorUnit','priceUnit']),
 CHECK(payload-ARRAY['countryCode','regionObjectId','displayName','effectiveFromMonth','effectiveToMonthExclusive',
  'emissionFactorKgCo2PerKwh','priceCnyPerTonne','factorSource','priceSource','factorUnit','priceUnit']='{}'::jsonb)
);
CREATE INDEX province_carbon_region_idx ON public.province_carbon_reference(country_code,region_object_id);
ALTER TABLE public.province_carbon_reference OWNER TO yhcpower_app;
REVOKE ALL ON public.province_carbon_reference FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.province_carbon_reference TO yhcpower_runtime;
CREATE FUNCTION public.province_carbon_payload_guard() RETURNS trigger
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
ALTER FUNCTION public.province_carbon_payload_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.province_carbon_payload_guard() FROM PUBLIC;
CREATE TRIGGER province_carbon_payload_guard BEFORE INSERT OR UPDATE OR DELETE ON public.province_carbon_reference
 FOR EACH ROW EXECUTE FUNCTION public.province_carbon_payload_guard();
CREATE FUNCTION public.province_carbon_publish_guard() RETURNS trigger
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
ALTER FUNCTION public.province_carbon_publish_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.province_carbon_publish_guard() FROM PUBLIC;
CREATE TRIGGER province_carbon_publish_guard BEFORE UPDATE ON public.catalog_release
 FOR EACH ROW EXECUTE FUNCTION public.province_carbon_publish_guard();
INSERT INTO public.schema_migration(version) VALUES('000082_province_carbon_reference');
COMMIT;
