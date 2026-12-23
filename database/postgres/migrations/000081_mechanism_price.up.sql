BEGIN;

-- Independent policy facts. No TOU, historic prices or physical defaults change.
CREATE TABLE public.mechanism_price (
 release_id uuid PRIMARY KEY REFERENCES public.catalog_release(release_id),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
 country_code text GENERATED ALWAYS AS (payload->>'countryCode') STORED NOT NULL,
 region_object_id uuid GENERATED ALWAYS AS ((payload->>'regionObjectId')::uuid) STORED NOT NULL,
 model_code text GENERATED ALWAYS AS (payload->>'modelCode') STORED NOT NULL,
 project_type text GENERATED ALWAYS AS (payload->>'projectType') STORED NOT NULL,
 effective_from text GENERATED ALWAYS AS (payload->>'effectiveFromMonth') STORED NOT NULL,
 effective_to text GENERATED ALWAYS AS (payload->>'effectiveToMonthExclusive') STORED,
 CHECK(country_code ~ '^[A-Z]{2}$'),
 CHECK(model_code IN ('PV','WIND')),
 CHECK(project_type IN ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE')),
 CHECK(effective_from ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 CHECK(effective_to IS NULL OR (effective_to ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND effective_to>effective_from)),
 CHECK(payload->>'currency'='CNY'),
 CHECK(length(btrim(payload->>'displayName')) BETWEEN 1 AND 2000),
 CHECK(length(btrim(payload->>'projectBatch')) BETWEEN 1 AND 2000),
 CHECK(length(btrim(payload->>'applicableCondition')) BETWEEN 1 AND 2000),
 CHECK(payload ?& ARRAY['countryCode','regionObjectId','displayName','modelCode','projectType','projectBatch',
   'applicableCondition','effectiveFromMonth','effectiveToMonthExclusive','mechanismPriceCnyPerKwh',
   'marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh','currency','taxIncluded']),
 CHECK(payload - ARRAY['countryCode','regionObjectId','displayName','modelCode','projectType','projectBatch',
   'applicableCondition','effectiveFromMonth','effectiveToMonthExclusive','mechanismPriceCnyPerKwh',
   'marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh','currency','taxIncluded'] = '{}'::jsonb),
 CHECK(jsonb_typeof(payload->'taxIncluded') IN ('boolean','null'))
);
CREATE INDEX mechanism_price_region_idx ON public.mechanism_price(country_code,region_object_id,model_code,project_type);
ALTER TABLE public.mechanism_price OWNER TO yhcpower_app;
REVOKE ALL ON public.mechanism_price FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.mechanism_price TO yhcpower_runtime;

CREATE FUNCTION public.mechanism_price_payload_guard() RETURNS trigger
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
ALTER FUNCTION public.mechanism_price_payload_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.mechanism_price_payload_guard() FROM PUBLIC;
CREATE TRIGGER mechanism_price_payload_guard BEFORE INSERT OR UPDATE OR DELETE ON public.mechanism_price
 FOR EACH ROW EXECUTE FUNCTION public.mechanism_price_payload_guard();

CREATE FUNCTION public.mechanism_price_publish_guard() RETURNS trigger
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
ALTER FUNCTION public.mechanism_price_publish_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.mechanism_price_publish_guard() FROM PUBLIC;
CREATE TRIGGER mechanism_price_publish_guard BEFORE UPDATE ON public.catalog_release
 FOR EACH ROW EXECUTE FUNCTION public.mechanism_price_publish_guard();
INSERT INTO public.schema_migration(version) VALUES('000081_mechanism_price');
COMMIT;
