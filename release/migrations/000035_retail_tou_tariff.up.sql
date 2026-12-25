BEGIN;

ALTER TABLE public.catalog_ui_generation
  DROP CONSTRAINT catalog_ui_generation_catalog_type_check;
ALTER TABLE public.catalog_ui_generation
  ADD CONSTRAINT catalog_ui_generation_catalog_type_check
  CHECK (catalog_type IN ('geo-grid','tou-plans','proxy-tariffs','retail-tou-tariffs'));
INSERT INTO public.catalog_ui_generation(catalog_type,generation,source_updated_at)
VALUES ('retail-tou-tariffs',1,statement_timestamp());
CREATE OR REPLACE FUNCTION public.bump_catalog_ui_generation(p_catalog_types text[])
RETURNS TABLE(catalog_type text,generation bigint,source_updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE requested_type text;
BEGIN
  IF p_catalog_types IS NULL OR cardinality(p_catalog_types)=0
     OR EXISTS (
       SELECT 1 FROM pg_catalog.unnest(p_catalog_types) AS value(catalog_type)
       LEFT JOIN public.catalog_ui_generation known ON known.catalog_type=value.catalog_type
       WHERE value.catalog_type IS NULL OR known.catalog_type IS NULL
     ) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_UI_GENERATION_TYPE_INVALID';
  END IF;
  FOR requested_type IN
    SELECT DISTINCT value.catalog_type
    FROM pg_catalog.unnest(p_catalog_types) AS value(catalog_type)
    ORDER BY value.catalog_type
  LOOP
    PERFORM target.generation FROM public.catalog_ui_generation AS target
      WHERE target.catalog_type=requested_type FOR UPDATE;
    UPDATE public.catalog_ui_generation AS target
      SET generation=target.generation+1,source_updated_at=statement_timestamp()
      WHERE target.catalog_type=requested_type;
  END LOOP;
  RETURN QUERY
    SELECT target.catalog_type,target.generation,target.source_updated_at
    FROM public.catalog_ui_generation AS target
    WHERE target.catalog_type=ANY(p_catalog_types)
    ORDER BY CASE target.catalog_type
      WHEN 'geo-grid' THEN 1 WHEN 'tou-plans' THEN 2
      WHEN 'proxy-tariffs' THEN 3 WHEN 'retail-tou-tariffs' THEN 4 END;
END;
$$;

-- A separate retail price class: it is never a Chinese proxy-purchase price.
-- This first record schema is limited to verified Vietnamese production-use
-- retail TOU prices. Future countries require their own reviewed schema.
CREATE TABLE public.retail_tou_tariff (
  release_id uuid PRIMARY KEY REFERENCES public.catalog_release(release_id) ON DELETE CASCADE,
  country_code text NOT NULL CHECK (country_code = 'VN'),
  price_area_object_id uuid NOT NULL REFERENCES public.catalog_object(object_id),
  price_area_release_id uuid NOT NULL REFERENCES public.catalog_release(release_id),
  billing_period text NOT NULL CHECK (billing_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  use_purpose text NOT NULL CHECK (use_purpose = 'PRODUCTION'),
  voltage_band text NOT NULL CHECK (voltage_band ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  voltage_band_label text NOT NULL CHECK (length(btrim(voltage_band_label)) BETWEEN 1 AND 128),
  currency text NOT NULL CHECK (currency = 'VND'),
  energy_unit text NOT NULL CHECK (energy_unit = 'VND/kWh'),
  tax_included boolean NOT NULL
);
CREATE TABLE public.retail_tou_rate (
  release_id uuid NOT NULL REFERENCES public.retail_tou_tariff(release_id) ON DELETE CASCADE,
  tier_code text NOT NULL CHECK (tier_code IN ('SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY')),
  -- Unscaled numeric preserves the reviewed decimal exactly; no implicit rounding.
  energy_price numeric NOT NULL CHECK (energy_price >= 0),
  PRIMARY KEY (release_id,tier_code)
);
ALTER TABLE public.retail_tou_tariff OWNER TO yhcpower_app;
ALTER TABLE public.retail_tou_rate OWNER TO yhcpower_app;
REVOKE ALL ON public.retail_tou_tariff,public.retail_tou_rate FROM PUBLIC,yhcpower_runtime;
GRANT SELECT ON public.retail_tou_tariff,public.retail_tou_rate TO yhcpower_runtime;
CREATE INDEX retail_tou_tariff_area_month_idx
  ON public.retail_tou_tariff(price_area_object_id,billing_period,use_purpose,voltage_band);

-- Country-zone revisions and the first formal TOU/retail publication must
-- serialize on the same row. This trigger sorts before the existing TOU
-- family lock and validates the month against the committed zone afterward.
CREATE FUNCTION public.catalog_country_zone_publication_lock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  category text;
  area_id uuid;
  area_country text;
  country_zone text;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code INTO category FROM public.catalog_object WHERE object_id = NEW.object_id;
  IF category = 'TOU_PLAN' AND NEW.schema_version = '3.0.0' THEN
    SELECT price_area_object_id INTO area_id FROM public.tou_plan_v3 WHERE release_id = NEW.release_id;
  ELSIF category = 'TOU_PLAN' AND NEW.schema_version = '4.0.0' THEN
    SELECT price_area_object_id INTO area_id FROM public.tou_plan_v4 WHERE release_id = NEW.release_id;
  ELSIF category = 'RETAIL_TOU_TARIFF' THEN
    SELECT price_area_object_id INTO area_id FROM public.retail_tou_tariff WHERE release_id = NEW.release_id;
  ELSE
    RETURN NEW;
  END IF;
  IF area_id IS NULL THEN RETURN NEW; END IF;
  SELECT country_code INTO area_country FROM public.catalog_price_area_country
    WHERE price_area_object_id = area_id;
  IF area_country IS NULL THEN RETURN NEW; END IF;
  SELECT default_time_zone INTO country_zone FROM public.catalog_country_time_zone
    WHERE country_code = area_country FOR SHARE;
  IF country_zone IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'COUNTRY_TIME_ZONE_REQUIRED';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_country_zone_publication_lock() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_country_zone_publication_lock() FROM PUBLIC;
CREATE TRIGGER catalog_a_country_zone_publication_lock_trigger
  BEFORE UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_country_zone_publication_lock();

CREATE FUNCTION public.catalog_retail_tou_publish_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  category text;
  object_scope text;
  object_owner uuid;
  payload public.retail_tou_tariff%ROWTYPE;
  local_start timestamp;
  local_end timestamp;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id INTO category,object_scope,object_owner
    FROM public.catalog_object WHERE object_id = NEW.object_id;
  IF category <> 'RETAIL_TOU_TARIFF' THEN RETURN NEW; END IF;
  IF NEW.schema_version <> '1.0.0' OR object_scope <> 'GLOBAL' OR object_owner IS NOT NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'RETAIL_TOU_SCHEMA_INVALID';
  END IF;
  SELECT * INTO payload FROM public.retail_tou_tariff WHERE release_id = NEW.release_id;
  IF NOT FOUND OR (SELECT count(*) FROM public.retail_tou_rate WHERE release_id = NEW.release_id) NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION USING MESSAGE = 'RETAIL_TOU_PAYLOAD_REQUIRED';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.catalog_price_area_country area
    JOIN public.catalog_release price_release
      ON price_release.release_id = payload.price_area_release_id
    JOIN public.catalog_object price_object
      ON price_object.object_id = price_release.object_id
    WHERE area.price_area_object_id = payload.price_area_object_id
      AND area.country_code = payload.country_code
      AND price_release.object_id = payload.price_area_object_id
      AND price_release.status = 'PUBLISHED'
      AND price_object.category_code = 'PRICE_AREA'
  ) THEN
    RAISE EXCEPTION USING MESSAGE = 'RETAIL_TOU_COUNTRY_SCOPE_CONFLICT';
  END IF;
  local_start := NEW.valid_from AT TIME ZONE 'Asia/Ho_Chi_Minh';
  local_end := NEW.valid_to AT TIME ZONE 'Asia/Ho_Chi_Minh';
  IF NEW.valid_to IS NULL OR local_start <> date_trunc('month',local_start)
     OR to_char(local_start,'YYYY-MM') <> payload.billing_period
     OR local_end <> local_start + interval '1 month' THEN
    RAISE EXCEPTION USING MESSAGE = 'RETAIL_TOU_MONTH_WINDOW_INVALID';
  END IF;
  -- Serialize competing formal publications for this area's exact business key.
  PERFORM 1 FROM public.catalog_object
    WHERE object_id = payload.price_area_object_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.retail_tou_tariff prior
    JOIN public.catalog_release formal USING(release_id)
    WHERE formal.status = 'PUBLISHED' AND formal.release_id <> NEW.release_id
      AND prior.price_area_object_id = payload.price_area_object_id
      AND prior.billing_period = payload.billing_period
      AND prior.use_purpose = payload.use_purpose
      AND prior.voltage_band = payload.voltage_band
  ) THEN
    RAISE EXCEPTION USING MESSAGE = 'CURRENT_FORMAL_VALUE_CONFLICT';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_retail_tou_publish_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_retail_tou_publish_guard() FROM PUBLIC;
CREATE TRIGGER catalog_retail_tou_publish_trigger
  BEFORE UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_retail_tou_publish_guard();

-- The existing exact-delete guard accepts a retail ticket in addition to its
-- original proxy ticket. It still rejects every unticketed formal DELETE.
CREATE TABLE public.catalog_retail_tou_delete_ticket (
  transaction_id bigint NOT NULL,
  release_id uuid NOT NULL,
  object_id uuid NOT NULL,
  PRIMARY KEY (transaction_id,release_id)
);
ALTER TABLE public.catalog_retail_tou_delete_ticket OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON public.catalog_retail_tou_delete_ticket FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT,DELETE ON public.catalog_retail_tou_delete_ticket TO yhcpower_catalog_delete_owner;
GRANT SELECT ON public.catalog_retail_tou_delete_ticket TO yhcpower_app;
-- FOR UPDATE on the rate rows requires UPDATE privilege. This is a NOLOGIN
-- function-owner role; published row mutations remain trigger-protected.
GRANT SELECT,UPDATE,DELETE ON public.retail_tou_tariff,public.retail_tou_rate TO yhcpower_catalog_delete_owner;
GRANT SELECT,DELETE ON public.catalog_review_publication_release,
  public.catalog_review_publication_candidate TO yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_retail_tou_ticket_commit_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_retail_tou_delete_ticket
             WHERE transaction_id=NEW.transaction_id) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TICKET_NOT_CLEARED';
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.catalog_retail_tou_ticket_commit_guard() OWNER TO yhcpower_app;
CREATE CONSTRAINT TRIGGER catalog_retail_tou_ticket_commit_trigger
  AFTER INSERT ON public.catalog_retail_tou_delete_ticket
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.catalog_retail_tou_ticket_commit_guard();

CREATE FUNCTION public.catalog_retail_tou_delete_ticketed(target_release_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.catalog_retail_tou_delete_ticket ticket
    JOIN public.catalog_release release ON release.release_id=ticket.release_id
    JOIN public.catalog_object object ON object.object_id=release.object_id
    WHERE ticket.transaction_id=txid_current() AND ticket.release_id=target_release_id
      AND ticket.object_id=release.object_id AND release.status='INACTIVE'
      AND release.schema_version='1.0.0' AND object.category_code='RETAIL_TOU_TARIFF'
  );
$$;
ALTER FUNCTION public.catalog_retail_tou_delete_ticketed(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_retail_tou_delete_ticketed(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_retail_tou_delete_ticketed(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

CREATE OR REPLACE FUNCTION public.catalog_proxy_v22_exact_delete_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE current_status text;
BEGIN
  IF TG_TABLE_NAME='catalog_object' THEN
    IF (
      (OLD.category_code='PROXY_TARIFF' AND EXISTS (
        SELECT 1 FROM public.catalog_proxy_v22_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id))
      OR (OLD.category_code='TOU_PLAN' AND EXISTS (
        SELECT 1 FROM public.catalog_tou_exact_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id))
      OR (OLD.category_code='REGION_PRICE_AREA_BINDING' AND EXISTS (
        SELECT 1 FROM public.catalog_geo_binding_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id))
      OR (OLD.category_code='RETAIL_TOU_TARIFF' AND EXISTS (
        SELECT 1 FROM public.catalog_retail_tou_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id))
    ) AND NOT EXISTS (SELECT 1 FROM public.catalog_release WHERE object_id=OLD.object_id)
    THEN RETURN OLD; END IF;
    RAISE EXCEPTION USING MESSAGE='CATALOG_OBJECT_IMMUTABLE';
  END IF;
  SELECT status INTO current_status FROM public.catalog_release WHERE release_id=OLD.release_id;
  IF current_status='DRAFT' THEN RETURN OLD; END IF;
  IF public.catalog_proxy_v22_delete_ticketed(OLD.release_id)
    OR public.catalog_tou_exact_delete_ticketed(OLD.release_id)
    OR public.catalog_geo_binding_delete_ticketed(OLD.release_id)
    OR public.catalog_retail_tou_delete_ticketed(OLD.release_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
END;
$$;

CREATE OR REPLACE FUNCTION public.catalog_review_publication_append_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' AND TG_TABLE_NAME IN
    ('catalog_review_publication_release','catalog_review_publication_candidate') THEN
    IF public.catalog_tou_exact_delete_ticketed(OLD.release_id)
       OR public.catalog_proxy_v22_delete_ticketed(OLD.release_id)
       OR public.catalog_retail_tou_delete_ticketed(OLD.release_id) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING MESSAGE='CATALOG_REVIEW_PUBLICATION_APPEND_ONLY';
END;
$$;
CREATE TRIGGER catalog_retail_tou_main_immutable_trigger
  BEFORE INSERT OR UPDATE ON public.retail_tou_tariff
  FOR EACH ROW EXECUTE FUNCTION public.proxy_tariff_v22_immutable_payload();
CREATE TRIGGER catalog_retail_tou_rate_immutable_trigger
  BEFORE INSERT OR UPDATE ON public.retail_tou_rate
  FOR EACH ROW EXECUTE FUNCTION public.proxy_tariff_v22_immutable_payload();
CREATE TRIGGER catalog_retail_tou_main_exact_delete_trigger
  BEFORE DELETE ON public.retail_tou_tariff
  FOR EACH ROW EXECUTE FUNCTION public.catalog_proxy_v22_exact_delete_guard();
CREATE TRIGGER catalog_retail_tou_rate_exact_delete_trigger
  BEFORE DELETE ON public.retail_tou_rate
  FOR EACH ROW EXECUTE FUNCTION public.catalog_proxy_v22_exact_delete_guard();

CREATE TABLE public.catalog_retail_tou_delete_audit (
  deletion_id uuid PRIMARY KEY,
  target_release_id uuid NOT NULL,
  target_object_id uuid NOT NULL,
  selection_fingerprint text NOT NULL,
  deleted_by uuid NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
ALTER TABLE public.catalog_retail_tou_delete_audit OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON public.catalog_retail_tou_delete_audit FROM PUBLIC,yhcpower_runtime;
GRANT INSERT ON public.catalog_retail_tou_delete_audit TO yhcpower_catalog_delete_owner;
CREATE TRIGGER catalog_retail_tou_delete_audit_immutable_trigger
  BEFORE UPDATE OR DELETE ON public.catalog_retail_tou_delete_audit
  FOR EACH ROW EXECUTE FUNCTION public.catalog_object_immutable();

CREATE FUNCTION public.catalog_retail_tou_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; rates jsonb; sources jsonb; refs jsonb; snapshot jsonb;
BEGIN
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
    to_jsonb(price) AS price_data INTO target
  FROM public.catalog_release release
  JOIN public.catalog_object object USING(object_id)
  JOIN public.retail_tou_tariff price USING(release_id)
  WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
    AND release.schema_version='1.0.0' AND object.category_code='RETAIL_TOU_TARIFF';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(rate) ORDER BY rate.tier_code),'[]'::jsonb)
    INTO rates FROM public.retail_tou_rate rate WHERE rate.release_id=target_release_id;
  SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb)
    INTO sources FROM public.catalog_release_source source WHERE source.release_id=target_release_id;
  refs := jsonb_build_object(
    'reviewRelease',(SELECT count(*) FROM public.catalog_review_publication_release WHERE release_id=target_release_id),
    'reviewCandidate',(SELECT count(*) FROM public.catalog_review_publication_candidate WHERE release_id=target_release_id));
  snapshot := jsonb_build_object('release',to_jsonb(target),'rates',rates,'sources',sources,'references',refs);
  RETURN jsonb_build_object('targetReleaseId',target_release_id,
    'targetObjectId',target.object_id,'countryCode',target.price_data->>'country_code',
    'priceAreaObjectId',target.price_data->>'price_area_object_id',
    'billingPeriod',target.price_data->>'billing_period',
    'usePurpose',target.price_data->>'use_purpose',
    'voltageBand',target.price_data->>'voltage_band',
    'rateCount',jsonb_array_length(rates),'references',refs,
    'fingerprint',md5(snapshot::text));
END;
$$;
ALTER FUNCTION public.catalog_retail_tou_delete_preview(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_retail_tou_delete_preview(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_retail_tou_delete_preview(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_delete_retail_tou_exact(
  target_release_id uuid,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; preview jsonb; deletion_id uuid;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT release.object_id,price.price_area_object_id,price.billing_period,
    price.use_purpose,price.voltage_band INTO target
  FROM public.catalog_release release
  JOIN public.catalog_object object USING(object_id)
  JOIN public.retail_tou_tariff price USING(release_id)
  WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
    AND release.schema_version='1.0.0' AND object.category_code='RETAIL_TOU_TARIFF';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(
    'RETAIL_TOU_TARIFF',target.price_area_object_id,target.billing_period,
    target.use_purpose,target.voltage_band)::text,0));
  PERFORM object_id FROM public.catalog_object WHERE object_id=target.price_area_object_id FOR UPDATE;
  PERFORM object_id FROM public.catalog_object WHERE object_id=target.object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=target_release_id FOR UPDATE;
  PERFORM release_id,tier_code FROM public.retail_tou_rate
    WHERE release_id=target_release_id ORDER BY tier_code FOR UPDATE;
  PERFORM release_id,source_id FROM public.catalog_release_source
    WHERE release_id=target_release_id ORDER BY source_id FOR UPDATE;
  preview := public.catalog_retail_tou_delete_preview(target_release_id);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  INSERT INTO public.catalog_retail_tou_delete_ticket(transaction_id,release_id,object_id)
    VALUES (txid_current(),target_release_id,target.object_id);
  UPDATE public.catalog_release SET status='INACTIVE'
    WHERE release_id=target_release_id AND status='PUBLISHED';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.catalog_review_publication_release WHERE release_id=target_release_id;
  DELETE FROM public.catalog_review_publication_candidate WHERE release_id=target_release_id;
  DELETE FROM public.retail_tou_rate WHERE release_id=target_release_id;
  DELETE FROM public.retail_tou_tariff WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release_source WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release WHERE release_id=target_release_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.catalog_object object WHERE object.object_id=target.object_id
    AND NOT EXISTS (SELECT 1 FROM public.catalog_release release WHERE release.object_id=object.object_id);
  DELETE FROM public.catalog_retail_tou_delete_ticket
    WHERE transaction_id=txid_current() AND release_id=target_release_id;
  deletion_id := gen_random_uuid();
  INSERT INTO public.catalog_retail_tou_delete_audit
    (deletion_id,target_release_id,target_object_id,selection_fingerprint,deleted_by)
  VALUES (deletion_id,target_release_id,target.object_id,expected_fingerprint,actor_id);
  PERFORM * FROM public.bump_catalog_ui_generation(ARRAY['retail-tou-tariffs']::text[]);
  RETURN jsonb_build_object('status','DELETED','targetReleaseId',target_release_id,
    'targetObjectId',target.object_id,'deletionId',deletion_id);
END;
$$;
ALTER FUNCTION public.catalog_delete_retail_tou_exact(uuid,text,uuid) OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_delete_retail_tou_exact(uuid,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.catalog_delete_retail_tou_exact(uuid,text,uuid) FROM yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_delete_retail_tou_exact(uuid,text,uuid) TO yhcpower_app;

INSERT INTO public.schema_migration(version) VALUES ('000035_retail_tou_tariff');
COMMIT;
