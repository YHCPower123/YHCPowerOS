BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.catalog_release r JOIN public.catalog_object o USING(object_id) WHERE o.category_code='ESG_MARKET_REFERENCE' AND r.schema_version='2.0.0') THEN RAISE EXCEPTION 'ESG_MANUAL_ROLLBACK_HAS_V2_DATA'; END IF;
END $$;
ALTER TABLE public.esg_market_reference DROP CONSTRAINT esg_market_scope_basis_check;
ALTER TABLE public.esg_market_reference ADD CONSTRAINT esg_market_scope_basis_check CHECK((
 (reference_kind='CARBON_CEA' AND country_code='CN' AND region_object_id IS NULL AND model_code IS NULL AND payload->>'unit'='CNY/tCO2' AND payload->>'priceBasis'='TURNOVER_VOLUME') OR
 (reference_kind='EXPORT_POWER' AND region_object_id IS NOT NULL AND model_code IN ('PV','WIND') AND payload->>'unit'='CNY/kWh' AND payload->>'priceBasis'='OFFICIAL_PUBLISHED_AVERAGE')
) IS TRUE);
CREATE OR REPLACE FUNCTION public.esg_market_payload_guard() RETURNS trigger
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

CREATE OR REPLACE FUNCTION public.esg_market_publish_guard() RETURNS trigger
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

DELETE FROM public.schema_migration WHERE version='000085_esg_manual_reference';
COMMIT;
