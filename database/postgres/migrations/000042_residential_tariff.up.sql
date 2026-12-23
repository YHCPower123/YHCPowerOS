BEGIN;
-- 41 belongs to the paused auth slice. This migration depends only on 1–40.
-- Retail v1 remains unchanged; v2 stores exact source strings and policy-month facts.
CREATE TABLE public.residential_tariff (
  release_id uuid PRIMARY KEY REFERENCES public.catalog_release(release_id),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  country_code text GENERATED ALWAYS AS (payload->>'countryCode') STORED NOT NULL,
  price_area_object_id uuid GENERATED ALWAYS AS ((payload->>'priceAreaObjectId')::uuid) STORED NOT NULL,
  scheme_code text GENERATED ALWAYS AS (payload->>'schemeCode') STORED NOT NULL,
  effective_from text GENERATED ALWAYS AS (payload->>'effectiveFromMonth') STORED NOT NULL,
  effective_to_exclusive text GENERATED ALWAYS AS (payload->>'effectiveToMonthExclusive') STORED,
  CHECK(country_code ~ '^[A-Z]{2}$'),
  CHECK(scheme_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  CHECK(payload->>'usePurpose'='RESIDENTIAL' AND payload->>'voltageBand'='LT_1_KV'),
  CHECK(payload->>'energyUnit'=(payload->>'currency')||'/kWh'),
  CHECK(effective_from ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND effective_from>='2023-01'),
  CHECK(effective_to_exclusive IS NULL OR effective_to_exclusive ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
ALTER TABLE public.residential_tariff OWNER TO yhcpower_app;
REVOKE ALL ON public.residential_tariff FROM PUBLIC,yhcpower_runtime;
-- Draft payload replacement only; formal deletion requires a private transaction ticket.
GRANT SELECT,INSERT,UPDATE,DELETE ON public.residential_tariff TO yhcpower_runtime;
GRANT SELECT,UPDATE ON public.catalog_formal_data_revision TO yhcpower_runtime;
CREATE INDEX residential_tariff_selection_idx ON public.residential_tariff(country_code,price_area_object_id,scheme_code,effective_from);

CREATE FUNCTION public.residential_payload_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r record; selected_id uuid;
BEGIN
  selected_id:=CASE WHEN TG_OP='DELETE' THEN OLD.release_id ELSE NEW.release_id END;
  IF TG_OP='UPDATE' AND NEW.release_id<>OLD.release_id THEN
    RAISE EXCEPTION 'RESIDENTIAL_IDENTITY_IMMUTABLE';
  END IF;
  SELECT cr.*,co.category_code INTO r FROM public.catalog_release cr
    JOIN public.catalog_object co USING(object_id) WHERE cr.release_id=selected_id FOR UPDATE OF cr;
  IF TG_OP='DELETE' AND public.catalog_retail_tou_delete_ticketed(selected_id) THEN RETURN OLD; END IF;
  IF r.status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'RESIDENTIAL_PUBLISHED_IMMUTABLE'; END IF;
  IF r.schema_version<>'2.0.0' OR r.category_code<>'RETAIL_TOU_TARIFF' THEN RAISE EXCEPTION 'RESIDENTIAL_SCHEMA_INVALID'; END IF;
  IF TG_OP<>'DELETE' THEN
    -- Month-only storage; day values are never policy selection inputs.
    PERFORM ((NEW.payload->>'effectiveFromMonth')||'-01')::date;
    PERFORM ((NEW.payload->>'effectiveToMonthExclusive')||'-01')::date;
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;
$$;
ALTER FUNCTION public.residential_payload_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.residential_payload_guard() FROM PUBLIC;
CREATE TRIGGER residential_payload_guard BEFORE INSERT OR UPDATE OR DELETE ON public.residential_tariff
FOR EACH ROW EXECUTE FUNCTION public.residential_payload_guard();

CREATE FUNCTION public.residential_publish_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE category text; object_scope text; object_owner uuid; p public.residential_tariff%ROWTYPE;
BEGIN
  SELECT category_code,scope_type,owner_oem_id INTO category,object_scope,object_owner FROM public.catalog_object WHERE object_id=NEW.object_id;
  IF category<>'RETAIL_TOU_TARIFF' OR NEW.schema_version<>'2.0.0' THEN RETURN NEW; END IF;
  IF OLD.status='PUBLISHED' AND NEW.status='INACTIVE' AND EXISTS(
    SELECT FROM public.catalog_retail_tou_delete_ticket WHERE transaction_id=txid_current()
      AND release_id=OLD.release_id AND object_id=OLD.object_id) THEN RETURN NEW; END IF;
  IF OLD.status<>'DRAFT' AND NEW.status<>OLD.status THEN RAISE EXCEPTION 'RESIDENTIAL_PUBLISHED_IMMUTABLE'; END IF;
  IF NEW.status<>'PUBLISHED' OR OLD.status<>'DRAFT' THEN RETURN NEW; END IF;
  IF object_scope<>'GLOBAL' OR object_owner IS NOT NULL THEN RAISE EXCEPTION 'RESIDENTIAL_SCOPE_INVALID'; END IF;
  SELECT * INTO p FROM public.residential_tariff WHERE release_id=NEW.release_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESIDENTIAL_PAYLOAD_REQUIRED'; END IF;
  IF p.effective_to_exclusive IS NOT NULL AND p.effective_to_exclusive<=p.effective_from THEN
    RAISE EXCEPTION 'RESIDENTIAL_MONTH_REVIEW_REQUIRED';
  END IF;
  IF NOT EXISTS(SELECT FROM public.catalog_release_business_month WHERE release_id=NEW.release_id
      AND business_month=p.effective_from AND business_end_month IS NOT DISTINCT FROM p.effective_to_exclusive
      AND stopped_from_month IS NULL)
    OR NEW.valid_from IS DISTINCT FROM (p.effective_from||'-01T00:00:00Z')::timestamptz
    OR NEW.valid_to IS DISTINCT FROM (p.effective_to_exclusive||'-01T00:00:00Z')::timestamptz THEN
    RAISE EXCEPTION 'RESIDENTIAL_MONTH_WINDOW_INVALID';
  END IF;
  IF (SELECT country_code FROM public.catalog_price_area_country WHERE price_area_object_id=p.price_area_object_id) IS DISTINCT FROM p.country_code THEN
    RAISE EXCEPTION 'RESIDENTIAL_COUNTRY_SCOPE_CONFLICT';
  END IF;
  IF EXISTS(SELECT FROM public.catalog_release area JOIN public.catalog_object o USING(object_id)
    WHERE area.release_id=(p.payload->>'priceAreaReleaseId')::uuid AND (area.object_id<>p.price_area_object_id
      OR o.category_code<>'PRICE_AREA' OR o.scope_type<>'GLOBAL' OR o.owner_oem_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'RESIDENTIAL_PRICE_AREA_IDENTITY_MISMATCH';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(category,p.country_code,p.price_area_object_id,p.scheme_code)::text,0));
  IF EXISTS(SELECT FROM public.residential_tariff prior JOIN public.catalog_release formal USING(release_id)
    WHERE formal.status='PUBLISHED' AND prior.release_id<>p.release_id
      AND prior.country_code=p.country_code AND prior.price_area_object_id=p.price_area_object_id AND prior.scheme_code=p.scheme_code
      AND (prior.effective_to_exclusive IS NULL OR p.effective_from<prior.effective_to_exclusive)
      AND (p.effective_to_exclusive IS NULL OR prior.effective_from<p.effective_to_exclusive)) THEN
    RAISE EXCEPTION 'CURRENT_FORMAL_VALUE_CONFLICT';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.residential_publish_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.residential_publish_guard() FROM PUBLIC;
CREATE TRIGGER residential_publish_guard BEFORE UPDATE OF status ON public.catalog_release
FOR EACH ROW EXECUTE FUNCTION public.residential_publish_guard();

-- Existing v1 guard retains every check and delegates v2 to its own guard.
CREATE OR REPLACE FUNCTION public.catalog_retail_tou_publish_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE category text; object_scope text; object_owner uuid;
  payload public.retail_tou_tariff%ROWTYPE;
  month_start text; month_end text; area_country text;
BEGIN
  IF OLD.status<>'DRAFT' OR NEW.status<>'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id INTO category,object_scope,object_owner
    FROM public.catalog_object WHERE object_id=NEW.object_id;
  IF category<>'RETAIL_TOU_TARIFF' OR NEW.schema_version='2.0.0' THEN RETURN NEW; END IF;
  IF NEW.schema_version<>'1.0.0' OR object_scope<>'GLOBAL' OR object_owner IS NOT NULL THEN
    RAISE EXCEPTION USING MESSAGE='RETAIL_TOU_SCHEMA_INVALID';
  END IF;
  SELECT * INTO payload FROM public.retail_tou_tariff WHERE release_id=NEW.release_id;
  IF NOT FOUND OR (SELECT count(*) FROM public.retail_tou_rate WHERE release_id=NEW.release_id) NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION USING MESSAGE='RETAIL_TOU_PAYLOAD_REQUIRED';
  END IF;
  SELECT business_month,business_end_month INTO month_start,month_end
    FROM public.catalog_release_business_month WHERE release_id=NEW.release_id;
  IF month_start IS DISTINCT FROM payload.billing_period OR month_end IS DISTINCT FROM
    to_char((payload.billing_period||'-01')::date+interval '1 month','YYYY-MM') THEN
    RAISE EXCEPTION USING MESSAGE='RETAIL_TOU_MONTH_WINDOW_INVALID';
  END IF;
  SELECT country_code INTO area_country FROM public.catalog_price_area_country
    WHERE price_area_object_id=payload.price_area_object_id;
  IF area_country IS NOT NULL AND area_country<>payload.country_code THEN
    RAISE EXCEPTION USING MESSAGE='RETAIL_TOU_COUNTRY_SCOPE_CONFLICT';
  END IF;
  -- A deleted shared reference may remain unavailable; a reference that is
  -- present must still point to this exact area identity, category and scope.
  IF EXISTS(SELECT 1 FROM public.catalog_release referenced
    JOIN public.catalog_object identity ON identity.object_id=referenced.object_id
    WHERE referenced.release_id=payload.price_area_release_id AND (
      referenced.object_id<>payload.price_area_object_id OR identity.category_code<>'PRICE_AREA'
      OR identity.scope_type<>object_scope OR identity.owner_oem_id IS DISTINCT FROM object_owner)) THEN
    RAISE EXCEPTION USING MESSAGE='RETAIL_TOU_PRICE_AREA_IDENTITY_MISMATCH';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(
    category,object_scope,object_owner,payload.country_code,payload.price_area_object_id,
    payload.billing_period,payload.use_purpose,payload.voltage_band)::text,0));
  IF EXISTS(SELECT 1 FROM public.retail_tou_tariff prior
    JOIN public.catalog_release formal USING(release_id)
    WHERE formal.status IN ('PUBLISHED','INACTIVE') AND formal.release_id<>NEW.release_id
      AND prior.country_code=payload.country_code
      AND prior.price_area_object_id=payload.price_area_object_id
      AND prior.billing_period=payload.billing_period AND prior.use_purpose=payload.use_purpose
      AND prior.voltage_band=payload.voltage_band) THEN
    RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_retail_tou_publish_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_retail_tou_publish_guard() FROM PUBLIC;


-- Reuse the inaccessible transaction ticket for exact owned-row replacement.
-- Runtime cannot create tickets or delete catalog releases directly.
CREATE OR REPLACE FUNCTION public.catalog_retail_tou_delete_ticketed(target_release_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS(SELECT FROM public.catalog_retail_tou_delete_ticket ticket
    JOIN public.catalog_release release ON release.release_id=ticket.release_id
    JOIN public.catalog_object object ON object.object_id=release.object_id
    WHERE ticket.transaction_id=txid_current() AND ticket.release_id=target_release_id
      AND ticket.object_id=release.object_id AND release.status='INACTIVE'
      AND release.schema_version IN ('1.0.0','2.0.0') AND object.category_code='RETAIL_TOU_TARIFF');
$$;
ALTER FUNCTION public.catalog_retail_tou_delete_ticketed(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_retail_tou_delete_ticketed(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_retail_tou_delete_ticketed(uuid) TO yhcpower_catalog_delete_owner;
GRANT SELECT,DELETE ON public.residential_tariff TO yhcpower_catalog_delete_owner;

-- This action always publishes a validated draft. It exposes no standalone
-- deletion or stopping action. Unaffected date segments must retain exact facts.
CREATE FUNCTION public.catalog_publish_residential(main_id uuid,old_ids uuid[],retained_ids uuid[],actor uuid,publication_time timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; candidate record; previous record; selected uuid;
  new_ids uuid[]; coverage datemultirange;
BEGIN
  IF old_ids IS NULL OR retained_ids IS NULL OR actor IS NULL OR publication_time IS NULL THEN
    RAISE EXCEPTION 'RESIDENTIAL_PUBLICATION_INVALID';
  END IF;
  PERFORM revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE;
  SELECT cr.*,p.payload,p.country_code,p.price_area_object_id,p.scheme_code,p.effective_from,p.effective_to_exclusive
    INTO target FROM public.catalog_release cr JOIN public.catalog_object co USING(object_id)
    JOIN public.residential_tariff p USING(release_id)
    WHERE cr.release_id=main_id AND cr.status='DRAFT' AND cr.schema_version='2.0.0'
      AND co.category_code='RETAIL_TOU_TARIFF' AND co.scope_type='GLOBAL' AND co.owner_oem_id IS NULL
    FOR UPDATE OF cr;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESIDENTIAL_DRAFT_REQUIRED'; END IF;
  IF target.effective_to_exclusive IS NOT NULL AND target.effective_to_exclusive<=target.effective_from THEN
    RAISE EXCEPTION 'RESIDENTIAL_MONTH_REVIEW_REQUIRED';
  END IF;
  -- Domain resolves an open end against the next explicit policy month.
  -- Assert that decision here, including when runtime calls the function directly.
  IF target.effective_to_exclusive IS NULL AND EXISTS(
    SELECT FROM public.residential_tariff next_policy JOIN public.catalog_release formal USING(release_id)
    WHERE formal.status='PUBLISHED' AND next_policy.country_code=target.country_code
      AND next_policy.price_area_object_id=target.price_area_object_id AND next_policy.scheme_code=target.scheme_code
      AND next_policy.effective_from>target.effective_from) THEN
    RAISE EXCEPTION 'RESIDENTIAL_NEXT_POLICY_REQUIRED';
  END IF;
  new_ids:=ARRAY[main_id]||retained_ids;
  IF cardinality(new_ids)<>(SELECT count(DISTINCT id) FROM unnest(new_ids) id)
    OR cardinality(old_ids)<>(SELECT count(DISTINCT id) FROM unnest(old_ids) id) THEN
    RAISE EXCEPTION 'RESIDENTIAL_PUBLICATION_INVALID';
  END IF;
  FOREACH selected IN ARRAY new_ids LOOP
    SELECT cr.*,p.payload,p.country_code,p.price_area_object_id,p.scheme_code,p.effective_from,p.effective_to_exclusive
      INTO candidate FROM public.catalog_release cr JOIN public.residential_tariff p USING(release_id)
      WHERE cr.release_id=selected FOR UPDATE OF cr;
    IF NOT FOUND OR candidate.status<>'DRAFT' OR candidate.schema_version<>'2.0.0'
      OR candidate.object_id<>target.object_id OR candidate.country_code<>target.country_code
      OR candidate.price_area_object_id<>target.price_area_object_id OR candidate.scheme_code<>target.scheme_code THEN
      RAISE EXCEPTION 'RESIDENTIAL_REPLACEMENT_IDENTITY_MISMATCH';
    END IF;
    IF selected<>main_id AND NOT EXISTS(SELECT FROM public.residential_tariff old
      WHERE old.release_id=ANY(old_ids)
        AND old.payload-ARRAY['effectiveFromMonth','effectiveToMonthExclusive']=candidate.payload-ARRAY['effectiveFromMonth','effectiveToMonthExclusive']
        AND daterange((candidate.effective_from||'-01')::date,(candidate.effective_to_exclusive||'-01')::date,'[)')
          <@ daterange((old.effective_from||'-01')::date,(old.effective_to_exclusive||'-01')::date,'[)')) THEN
      RAISE EXCEPTION 'RESIDENTIAL_RETAINED_FACTS_CHANGED';
    END IF;
  END LOOP;
  SELECT range_agg(daterange((effective_from||'-01')::date,(effective_to_exclusive||'-01')::date,'[)')) INTO coverage
    FROM public.residential_tariff WHERE release_id=ANY(new_ids);
  FOREACH selected IN ARRAY old_ids LOOP
    SELECT cr.*,p.payload,p.country_code,p.price_area_object_id,p.scheme_code,p.effective_from,p.effective_to_exclusive
      INTO previous FROM public.catalog_release cr JOIN public.residential_tariff p USING(release_id)
      WHERE cr.release_id=selected FOR UPDATE OF cr;
    IF NOT FOUND OR previous.status<>'PUBLISHED' OR previous.schema_version<>'2.0.0'
      OR previous.object_id<>target.object_id OR previous.country_code<>target.country_code
      OR previous.price_area_object_id<>target.price_area_object_id OR previous.scheme_code<>target.scheme_code
      OR NOT (daterange((previous.effective_from||'-01')::date,(previous.effective_to_exclusive||'-01')::date,'[)') &&
        daterange((target.effective_from||'-01')::date,(target.effective_to_exclusive||'-01')::date,'[)'))
      OR NOT (daterange((previous.effective_from||'-01')::date,(previous.effective_to_exclusive||'-01')::date,'[)') <@ coverage) THEN
      RAISE EXCEPTION 'RESIDENTIAL_REPLACEMENT_WINDOW_INVALID';
    END IF;
    IF previous.effective_from=target.effective_from
      AND previous.payload->'provenance'->>'recordId' IS DISTINCT FROM target.payload->'provenance'->>'recordId' THEN
      RAISE EXCEPTION 'RESIDENTIAL_MONTH_REVIEW_REQUIRED';
    END IF;
    INSERT INTO public.catalog_retail_tou_delete_ticket(transaction_id,release_id,object_id)
      VALUES(txid_current(),selected,target.object_id);
    UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=selected;
    DELETE FROM public.residential_tariff WHERE release_id=selected;
    DELETE FROM public.catalog_release_source WHERE release_id=selected;
    DELETE FROM public.catalog_release WHERE release_id=selected;
  END LOOP;
  UPDATE public.catalog_release SET status='PUBLISHED',published_at=publication_time,published_by=actor
    WHERE release_id=ANY(new_ids);
  DELETE FROM public.catalog_retail_tou_delete_ticket WHERE transaction_id=txid_current() AND release_id=ANY(old_ids);
END;
$$;
ALTER FUNCTION public.catalog_publish_residential(uuid,uuid[],uuid[],uuid,timestamptz) OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_publish_residential(uuid,uuid[],uuid[],uuid,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_publish_residential(uuid,uuid[],uuid[],uuid,timestamptz) TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000042_residential_tariff');
COMMIT;
