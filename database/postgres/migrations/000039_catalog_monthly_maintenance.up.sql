BEGIN;

-- These are applicability attributes of the existing release, not another
-- catalog, retained candidate value or package version. Business timestamps
-- remain available for historical decoding but are not current selector inputs.
ALTER TABLE public.catalog_release_business_month
  ADD COLUMN business_end_month text,
  ADD COLUMN stopped_from_month text,
  -- Current maintenance audit only; never an applicability/selection input.
  ADD COLUMN stopped_by uuid,
  ADD COLUMN stopped_at timestamptz,
  ADD CONSTRAINT catalog_business_end_month_ck CHECK (
    business_end_month IS NULL OR
    (business_end_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND business_end_month>business_month)),
  ADD CONSTRAINT catalog_stopped_month_ck CHECK (
    stopped_from_month IS NULL OR
    (stopped_from_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND stopped_from_month>=business_month));

-- Migration-owned one-time normalization. Drafts remain mutable; correcting
-- a formal segment cannot move its identity to a different start month.
DROP TRIGGER catalog_release_business_month_guard_trigger
  ON public.catalog_release_business_month;

INSERT INTO public.catalog_release_business_month(release_id,business_month,business_end_month)
SELECT release.release_id,price.billing_period,
  to_char((price.billing_period||'-01')::date+interval '1 month','YYYY-MM')
FROM public.catalog_release release
JOIN public.proxy_tariff_v3 price USING(release_id)
WHERE price.billing_period IS NOT NULL
ON CONFLICT(release_id) DO NOTHING;
INSERT INTO public.catalog_release_business_month(release_id,business_month,business_end_month)
SELECT release.release_id,price.billing_period,
  to_char((price.billing_period||'-01')::date+interval '1 month','YYYY-MM')
FROM public.catalog_release release
JOIN public.retail_tou_tariff price USING(release_id)
ON CONFLICT(release_id) DO NOTHING;

-- 000038 already verified the historical start encoding. Apply that same
-- exact offset once to end boundaries, never on a country-dependent read.
CREATE TEMP TABLE monthly_end_backfill ON COMMIT DROP AS
SELECT month.release_id,
  release.valid_to AT TIME ZONE 'UTC'
    + ((month.business_month||'-01')::timestamp
       - release.valid_from AT TIME ZONE 'UTC') AS normalized_end
FROM public.catalog_release_business_month month
JOIN public.catalog_release release USING(release_id)
JOIN public.catalog_object object USING(object_id)
WHERE release.valid_to IS NOT NULL AND object.category_code NOT IN ('PROXY_TARIFF','RETAIL_TOU_TARIFF');
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM monthly_end_backfill
    WHERE normalized_end<>date_trunc('month',normalized_end)) THEN
    RAISE EXCEPTION USING MESSAGE='BUSINESS_END_MONTH_BACKFILL_UNRESOLVED';
  END IF;
END $$;
UPDATE public.catalog_release_business_month month
SET business_end_month=to_char(backfill.normalized_end,'YYYY-MM')
FROM monthly_end_backfill backfill WHERE backfill.release_id=month.release_id;

-- Materialize each successor boundary once. Reads must not derive this with
-- LEAD/MAX after a later release disappears, which would revive old values.
CREATE TEMP TABLE monthly_segment_keys ON COMMIT DROP AS
SELECT month.release_id,month.business_month,
  jsonb_build_array(object.scope_type,object.owner_oem_id,object.category_code)
  || CASE
    WHEN object.category_code='TOU_PLAN'
      THEN jsonb_build_array(COALESCE(tou.price_area_object_id,exact.price_area_object_id))
    WHEN object.category_code='REGION_PRICE_AREA_BINDING'
      THEN jsonb_build_array(binding.region_object_id,binding.coverage_type)
    ELSE jsonb_build_array(release.object_id)
  END AS business_key
FROM public.catalog_release_business_month month
JOIN public.catalog_release release USING(release_id)
JOIN public.catalog_object object USING(object_id)
LEFT JOIN public.tou_plan_v3 tou USING(release_id)
LEFT JOIN public.tou_plan_v4 exact USING(release_id)
LEFT JOIN public.region_price_area_binding_v2 binding USING(release_id)
WHERE release.status IN ('PUBLISHED','INACTIVE')
  AND object.category_code IN ('PRICE_AREA','REGION_PRICE_AREA_BINDING','TOU_PLAN');
UPDATE public.catalog_release_business_month month
SET business_end_month=LEAST(month.business_end_month,next_boundary.start_month)
FROM (SELECT prior.release_id,min(later.business_month) AS start_month
      FROM monthly_segment_keys prior JOIN monthly_segment_keys later
        ON prior.business_key=later.business_key AND later.business_month>prior.business_month
      GROUP BY prior.release_id) next_boundary
WHERE next_boundary.release_id=month.release_id;

-- Consume exact existing stop facts into the same release boundary. Both
-- audited historical midnight encodings are decoded only here, not by reads.
CREATE TEMP TABLE monthly_stop_backfill ON COMMIT DROP AS
SELECT target_release_id AS release_id,
  CASE
    WHEN valid_from AT TIME ZONE 'UTC'=date_trunc('month',valid_from AT TIME ZONE 'UTC')
      THEN to_char(valid_from AT TIME ZONE 'UTC','YYYY-MM')
    WHEN to_char(valid_from AT TIME ZONE 'UTC','HH24:MI:SS') IN ('16:00:00','17:00:00')
      AND extract(day FROM (valid_from AT TIME ZONE 'UTC')+interval '1 day')=1
      THEN to_char((valid_from AT TIME ZONE 'UTC')+interval '1 day','YYYY-MM')
    ELSE NULL
  END AS stop_month
FROM public.catalog_tou_monthly_stop;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM monthly_stop_backfill WHERE stop_month IS NULL) THEN
    RAISE EXCEPTION USING MESSAGE='STOP_MONTH_BACKFILL_UNRESOLVED';
  END IF;
END $$;
UPDATE public.catalog_release_business_month month
SET stopped_from_month=stop.stop_month
FROM (SELECT release_id,min(stop_month) AS stop_month
      FROM monthly_stop_backfill GROUP BY release_id) stop
WHERE stop.release_id=month.release_id;
UPDATE public.catalog_release_business_month month
SET stopped_from_month=to_char(gap.valid_from AT TIME ZONE 'UTC','YYYY-MM')
FROM public.catalog_current_absence gap
WHERE gap.deleted_release_id=month.release_id AND gap.reason='STOPPED'
  AND (month.stopped_from_month IS NULL OR
       to_char(gap.valid_from AT TIME ZONE 'UTC','YYYY-MM')<month.stopped_from_month);

CREATE OR REPLACE FUNCTION public.catalog_release_business_month_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE current_status text;
BEGIN
  SELECT status INTO current_status FROM public.catalog_release
  WHERE release_id=CASE WHEN TG_OP='DELETE' THEN OLD.release_id ELSE NEW.release_id END FOR UPDATE;
  IF TG_OP='UPDATE' AND (NEW.release_id<>OLD.release_id OR
      (current_status IN ('PUBLISHED','INACTIVE') AND NEW.business_month<>OLD.business_month)) THEN
    RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_IMMUTABLE';
  END IF;
  IF TG_OP='INSERT' AND current_status<>'DRAFT' THEN
    RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_DRAFT_REQUIRED';
  END IF;
  IF TG_OP='DELETE' AND current_status IN ('PUBLISHED','INACTIVE') THEN
    RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_IMMUTABLE';
  END IF;
  IF TG_OP='UPDATE' AND current_status IN ('PUBLISHED','INACTIVE')
      AND NEW.business_end_month IS DISTINCT FROM OLD.business_end_month THEN
    PERFORM public.catalog_tou_monthly_assert_unique(NEW.release_id,NEW.business_month,NEW.business_end_month);
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER catalog_release_business_month_guard_trigger
BEFORE INSERT OR UPDATE OR DELETE ON public.catalog_release_business_month
FOR EACH ROW EXECUTE FUNCTION public.catalog_release_business_month_guard();

-- Boundary edits change the formal projection even when payload and envelope
-- are unchanged. Draft saves deliberately do not advance the formal revision.
CREATE FUNCTION public.catalog_business_boundary_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.catalog_release
    WHERE release_id=CASE WHEN TG_OP='DELETE' THEN OLD.release_id ELSE NEW.release_id END
      AND status IN ('PUBLISHED','INACTIVE'))
    AND (TG_OP<>'UPDATE' OR NEW IS DISTINCT FROM OLD) THEN
    UPDATE public.catalog_formal_data_revision SET revision=revision+1,
      source_updated_at=statement_timestamp() WHERE singleton=true;
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;
$$;
ALTER FUNCTION public.catalog_business_boundary_revision() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_business_boundary_revision() FROM PUBLIC;
CREATE TRIGGER catalog_business_boundary_revision_trigger
AFTER INSERT OR UPDATE OR DELETE ON public.catalog_release_business_month
FOR EACH ROW EXECUTE FUNCTION public.catalog_business_boundary_revision();

-- Countries, purposes and currency are explicit source data in the existing
-- retail class. No new class/API or national timezone prerequisite is needed.
ALTER TABLE public.retail_tou_tariff
  DROP CONSTRAINT retail_tou_tariff_country_code_check,
  DROP CONSTRAINT retail_tou_tariff_use_purpose_check,
  DROP CONSTRAINT retail_tou_tariff_currency_check,
  DROP CONSTRAINT retail_tou_tariff_energy_unit_check,
  ADD CONSTRAINT retail_tou_country_code_ck CHECK(country_code ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT retail_tou_use_purpose_ck CHECK(use_purpose ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  ADD CONSTRAINT retail_tou_currency_ck CHECK(currency ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT retail_tou_energy_unit_ck CHECK(energy_unit=currency||'/kWh');
-- 000038 already removed the country-zone publication trigger. Do not
-- recreate it here: explicit business months are the applicable boundaries.

CREATE OR REPLACE FUNCTION public.catalog_release_business_month_required()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE category text; month_key text;
BEGIN
  IF OLD.status<>'DRAFT' OR NEW.status<>'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code INTO category FROM public.catalog_object WHERE object_id=NEW.object_id;
  IF NOT (category='PRICE_AREA'
    OR (category='REGION_PRICE_AREA_BINDING' AND NEW.schema_version='2.0.0')
    OR (category='TOU_PLAN' AND NEW.schema_version IN ('3.0.0','4.0.0'))) THEN RETURN NEW; END IF;
  SELECT business_month INTO month_key FROM public.catalog_release_business_month WHERE release_id=NEW.release_id;
  IF month_key IS NULL THEN RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_REQUIRED'; END IF;
  -- valid_from / published_at are not alternative business-calendar inputs.
  RETURN NEW;
END;
$$;

-- The shared release may be removed. Keep its established UUID anchor only;
-- it carries no old price, status or supply value. Present identity is still
-- checked by Domain validation and the publication guard below.
ALTER TABLE public.tou_plan_v3
  DROP CONSTRAINT tou_plan_v3_price_area_release_id_fkey,
  ADD CONSTRAINT tou_plan_v3_price_area_release_anchor_fkey
    FOREIGN KEY(price_area_release_id) REFERENCES public.catalog_reference_release(release_id);
ALTER TABLE public.tou_plan_v4
  DROP CONSTRAINT tou_plan_v4_price_area_release_id_fkey,
  ADD CONSTRAINT tou_plan_v4_price_area_release_anchor_fkey
    FOREIGN KEY(price_area_release_id) REFERENCES public.catalog_reference_release(release_id);

-- One storage integrity check covers publication and formal endpoint edits.
-- It does not choose a record, fill gaps, or decide maintenance policy.
CREATE FUNCTION public.catalog_tou_monthly_assert_unique(
  selected_release_id uuid,month_start text,month_end text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE area_id uuid; release_scope text; release_owner uuid;
BEGIN
  SELECT COALESCE(plan3.price_area_object_id,plan4.price_area_object_id),
      identity.scope_type,identity.owner_oem_id
    INTO area_id,release_scope,release_owner
  FROM public.catalog_release release JOIN public.catalog_object identity USING(object_id)
  LEFT JOIN public.tou_plan_v3 plan3 USING(release_id)
  LEFT JOIN public.tou_plan_v4 plan4 USING(release_id)
  WHERE release.release_id=selected_release_id AND identity.category_code='TOU_PLAN'
    AND release.schema_version IN ('3.0.0','4.0.0');
  IF area_id IS NULL THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(
    'TOU_PLAN_FAMILY',release_scope,release_owner,area_id)::text,0));
  IF EXISTS(SELECT 1 FROM public.catalog_release prior
    JOIN public.catalog_object identity ON identity.object_id=prior.object_id
    JOIN public.catalog_release_business_month boundary ON boundary.release_id=prior.release_id
    LEFT JOIN public.tou_plan_v3 plan3 ON plan3.release_id=prior.release_id
    LEFT JOIN public.tou_plan_v4 plan4 ON plan4.release_id=prior.release_id
    WHERE prior.release_id<>selected_release_id AND prior.status IN ('PUBLISHED','INACTIVE')
      AND prior.schema_version IN ('3.0.0','4.0.0') AND identity.category_code='TOU_PLAN'
      AND identity.scope_type=release_scope AND identity.owner_oem_id IS NOT DISTINCT FROM release_owner
      AND COALESCE(plan3.price_area_object_id,plan4.price_area_object_id)=area_id
      AND (month_end IS NULL OR boundary.business_month<month_end)
      AND (boundary.business_end_month IS NULL OR month_start<boundary.business_end_month)) THEN
    RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505';
  END IF;
END;
$$;
ALTER FUNCTION public.catalog_tou_monthly_assert_unique(uuid,text,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_monthly_assert_unique(uuid,text,text) FROM PUBLIC,yhcpower_runtime;

-- Current TOU3/4 are two persisted formats, not two business families.
-- Keep the existing guard/trigger entry point, now serving both formats.
CREATE OR REPLACE FUNCTION public.catalog_tou_v4_publish_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE category text; release_scope text; release_owner uuid;
  area_id uuid; area_release_id uuid; month_start text; month_end text;
BEGIN
  IF OLD.status<>'DRAFT' OR NEW.status<>'PUBLISHED'
    OR NEW.schema_version NOT IN ('3.0.0','4.0.0') THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id INTO category,release_scope,release_owner
    FROM public.catalog_object WHERE object_id=NEW.object_id;
  IF category<>'TOU_PLAN' THEN RETURN NEW; END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_PUBLICATION_REQUIRES_READ_COMMITTED';
  END IF;
  IF NEW.schema_version='3.0.0' THEN
    SELECT price_area_object_id,price_area_release_id INTO area_id,area_release_id
      FROM public.tou_plan_v3 WHERE release_id=NEW.release_id;
  ELSE
    SELECT price_area_object_id,price_area_release_id INTO area_id,area_release_id
      FROM public.tou_plan_v4 WHERE release_id=NEW.release_id;
  END IF;
  IF area_id IS NULL THEN RAISE EXCEPTION USING MESSAGE='TOU_PAYLOAD_REQUIRED'; END IF;
  SELECT business_month,business_end_month INTO month_start,month_end
    FROM public.catalog_release_business_month WHERE release_id=NEW.release_id;
  IF month_start IS NULL THEN RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_REQUIRED'; END IF;
  -- Shared absence is legal; a present reference must retain exact identity.
  IF EXISTS(SELECT 1 FROM public.catalog_release referenced
    JOIN public.catalog_object identity ON identity.object_id=referenced.object_id
    WHERE referenced.release_id=area_release_id AND (
      referenced.object_id<>area_id OR identity.category_code<>'PRICE_AREA'
      OR identity.scope_type<>release_scope OR identity.owner_oem_id IS DISTINCT FROM release_owner)) THEN
    RAISE EXCEPTION USING MESSAGE='PRICE_AREA_IDENTITY_MISMATCH';
  END IF;
  PERFORM public.catalog_tou_monthly_assert_unique(NEW.release_id,month_start,month_end);
  RETURN NEW;
END;
$$;

-- Only remove TOU branches from these older cross-category guards. All
-- ADMIN_REGION, PRICE_AREA, binding and proxy branch bodies are copied
-- byte-for-byte from 000029/000038; their policy is not changed in this unit.
CREATE OR REPLACE FUNCTION public.catalog_country_scope_publish_guard_multi_country()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE category text; area_id uuid; region_id uuid;
  region_country text; area_country text; previous_country text;
  previous_level text; new_level text;
BEGIN
  IF OLD.status<>'DRAFT' OR NEW.status<>'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code INTO category FROM public.catalog_object
    WHERE object_id=NEW.object_id;
  IF category='ADMIN_REGION' THEN
    region_country:=public.catalog_country_code_for_region_release(NEW.release_id);
    SELECT public.catalog_country_code_for_region_release(prior.release_id),
      ar.region_level INTO previous_country,previous_level
    FROM public.catalog_release prior JOIN public.admin_region ar USING(release_id)
    WHERE prior.object_id=NEW.object_id AND prior.release_id<>NEW.release_id
      AND prior.status IN ('PUBLISHED','INACTIVE')
    ORDER BY prior.version DESC LIMIT 1;
    SELECT region_level INTO new_level FROM public.admin_region
      WHERE release_id=NEW.release_id;
    IF region_country IS NULL OR region_country !~ '^[A-Z]{2}$'
      OR (previous_country IS NOT NULL AND previous_country<>region_country)
      OR (previous_level IS NOT NULL AND previous_level<>new_level) THEN
      RAISE EXCEPTION USING MESSAGE='COUNTRY_SCOPE_CONFLICT';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.region_price_area_binding_v2 b
      JOIN public.catalog_release binding_release ON binding_release.release_id=b.release_id
      JOIN public.catalog_price_area_country area
        ON area.price_area_object_id=b.price_area_object_id
      WHERE binding_release.status='PUBLISHED'
        AND public.catalog_country_code_for_region(b.region_object_id) IS NOT NULL
        AND public.catalog_country_code_for_region(b.region_object_id)<>area.country_code
    ) THEN RAISE EXCEPTION USING MESSAGE='COUNTRY_SCOPE_CONFLICT'; END IF;
  ELSIF category='REGION_PRICE_AREA_BINDING' AND NEW.schema_version='2.0.0' THEN
    SELECT price_area_object_id,region_object_id INTO area_id,region_id
      FROM public.region_price_area_binding_v2 WHERE release_id=NEW.release_id;
    region_country:=public.catalog_country_code_for_region(region_id);
    IF region_country IS NULL OR region_country !~ '^[A-Z]{2}$' THEN
      RAISE EXCEPTION USING MESSAGE='COUNTRY_SCOPE_UNRESOLVED';
    END IF;
    INSERT INTO public.catalog_price_area_country(price_area_object_id,country_code)
      VALUES(area_id,region_country)
      ON CONFLICT(price_area_object_id) DO NOTHING;
    SELECT country_code INTO area_country FROM public.catalog_price_area_country
      WHERE price_area_object_id=area_id;
    IF area_country IS DISTINCT FROM region_country THEN
      RAISE EXCEPTION USING MESSAGE='COUNTRY_SCOPE_CONFLICT';
    END IF;
  ELSIF category='PROXY_TARIFF' AND NEW.schema_version='3.0.0' THEN
    SELECT price_area_object_id INTO area_id FROM public.proxy_tariff_v3
      WHERE release_id=NEW.release_id;
    SELECT country_code INTO area_country FROM public.catalog_price_area_country
      WHERE price_area_object_id=area_id;
    IF area_country IS DISTINCT FROM 'CN' THEN
      RAISE EXCEPTION USING MESSAGE='COUNTRY_SCOPE_CONFLICT';
    END IF;

  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.catalog_formal_identity_publish_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  category text;
  release_scope text;
  release_owner uuid;
  region_code_value text;
  area_code_value text;
  source_area uuid;
  effective_month timestamp;
  business_key text;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id
    INTO category,release_scope,release_owner FROM public.catalog_object
    WHERE object_id=NEW.object_id;
  -- Only the identities protected below need a fresh post-lock snapshot.
  -- Other catalog categories keep their existing publication behavior.
  IF (category IN ('ADMIN_REGION','PRICE_AREA')
      OR (category='TOU_PLAN' AND NEW.schema_version='3.0.0'))
      AND current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_PUBLICATION_REQUIRES_READ_COMMITTED';
  END IF;

  IF category='ADMIN_REGION' THEN
    SELECT region_code INTO region_code_value FROM public.admin_region WHERE release_id=NEW.release_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    business_key := jsonb_build_array(category,release_scope,release_owner,region_code_value)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM public.admin_region prior_region
      JOIN public.catalog_release prior ON prior.release_id=prior_region.release_id
      JOIN public.catalog_object prior_object ON prior_object.object_id=prior.object_id
      WHERE prior.status='PUBLISHED' AND prior.release_id<>NEW.release_id
        AND (prior.object_id<>NEW.object_id OR prior.valid_from=NEW.valid_from)
        AND prior_object.category_code=category AND prior_object.scope_type=release_scope
        AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
        AND prior_region.region_code=region_code_value
    ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;

  ELSIF category='PRICE_AREA' THEN
    SELECT price_area_code INTO area_code_value FROM public.price_area WHERE release_id=NEW.release_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    business_key := jsonb_build_array(category,release_scope,release_owner,area_code_value)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM public.price_area prior_area
      JOIN public.catalog_release prior ON prior.release_id=prior_area.release_id
      JOIN public.catalog_object prior_object ON prior_object.object_id=prior.object_id
      WHERE prior.status='PUBLISHED' AND prior.object_id<>NEW.object_id
        AND prior_object.category_code=category AND prior_object.scope_type=release_scope
        AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
        AND prior_area.price_area_code=area_code_value
    ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;


  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.catalog_current_formal_publish_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  category text;
  release_scope text;
  release_owner uuid;
  business_key text;
  tou tou_plan_v3%ROWTYPE;
  tou_is_base boolean;
  tariff proxy_tariff_v3%ROWTYPE;
  price_month text;
  price_end text;
  binding region_price_area_binding_v2%ROWTYPE;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id
    INTO category,release_scope,release_owner FROM catalog_object WHERE object_id=NEW.object_id;

  IF category='PRICE_AREA' THEN
    business_key := jsonb_build_array(category,release_scope,release_owner,
      NEW.object_id,NEW.valid_from)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM catalog_release prior
      WHERE prior.object_id=NEW.object_id AND prior.release_id<>NEW.release_id
        AND prior.status='PUBLISHED' AND prior.valid_from=NEW.valid_from
    ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;


  ELSIF category='PROXY_TARIFF' AND NEW.schema_version='3.0.0' THEN
    SELECT * INTO tariff FROM proxy_tariff_v3 WHERE release_id=NEW.release_id;
    IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_PAYLOAD_REQUIRED'; END IF;
    SELECT business_month,business_end_month INTO price_month,price_end
      FROM public.catalog_release_business_month WHERE release_id=NEW.release_id;
    IF price_month IS DISTINCT FROM tariff.billing_period OR price_month IS NULL
      OR price_end IS DISTINCT FROM to_char((tariff.billing_period||'-01')::date+interval '1 month','YYYY-MM') THEN
      RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_MONTH_WINDOW_INVALID';
    END IF;
    IF EXISTS(SELECT 1 FROM public.catalog_release referenced
      JOIN public.catalog_object identity ON identity.object_id=referenced.object_id
      WHERE referenced.release_id=tariff.price_area_release_id AND (
        referenced.object_id<>tariff.price_area_object_id OR identity.category_code<>'PRICE_AREA'
        OR identity.scope_type<>release_scope OR identity.owner_oem_id IS DISTINCT FROM release_owner)) THEN
      RAISE EXCEPTION USING MESSAGE='PRICE_AREA_IDENTITY_MISMATCH';
    END IF;
    -- City, source grid and capacity are not binding dimensions once the
    -- actual price area is known. A null field remains distinct from zero.
    business_key := jsonb_build_array(category,release_scope,release_owner,
      tariff.price_area_object_id,tariff.billing_period,tariff.user_category,
      tariff.user_type,tariff.billing_mode,tariff.voltage_level,tariff.tax_included)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM catalog_release prior
      JOIN catalog_object prior_object ON prior_object.object_id=prior.object_id
      JOIN proxy_tariff_v3 prior_tariff ON prior_tariff.release_id=prior.release_id
      WHERE prior.release_id<>NEW.release_id AND prior.status IN ('PUBLISHED','INACTIVE')
        AND prior.schema_version='3.0.0'
        AND prior_object.category_code=category AND prior_object.scope_type=release_scope
        AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
        AND prior_tariff.price_area_object_id=tariff.price_area_object_id
        AND prior_tariff.billing_period IS NOT DISTINCT FROM tariff.billing_period
        AND prior_tariff.user_category IS NOT DISTINCT FROM tariff.user_category
        AND prior_tariff.user_type IS NOT DISTINCT FROM tariff.user_type
        AND prior_tariff.billing_mode IS NOT DISTINCT FROM tariff.billing_mode
        AND prior_tariff.voltage_level IS NOT DISTINCT FROM tariff.voltage_level
        AND prior_tariff.tax_included=tariff.tax_included
    ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;

  ELSIF category='REGION_PRICE_AREA_BINDING' AND NEW.schema_version='2.0.0' THEN
    SELECT * INTO binding FROM region_price_area_binding_v2 WHERE release_id=NEW.release_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    business_key := jsonb_build_array(category,release_scope,release_owner,
      binding.region_object_id,binding.coverage_type,NEW.valid_from)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM catalog_release prior
      JOIN catalog_object prior_object ON prior_object.object_id=prior.object_id
      JOIN region_price_area_binding_v2 prior_binding ON prior_binding.release_id=prior.release_id
      WHERE prior.release_id<>NEW.release_id AND prior.status='PUBLISHED'
        AND prior.schema_version='2.0.0' AND prior.valid_from=NEW.valid_from
        AND prior_object.category_code=category AND prior_object.scope_type=release_scope
        AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
        AND prior_binding.region_object_id=binding.region_object_id
        AND prior_binding.coverage_type=binding.coverage_type
    ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.catalog_monthly_formal_identity_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE category text; release_scope text; release_owner uuid;
  month_key text; family_key jsonb; source_area uuid;
BEGIN
  IF OLD.status<>'DRAFT' OR NEW.status<>'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id
    INTO category,release_scope,release_owner
  FROM public.catalog_object WHERE object_id=NEW.object_id;
  SELECT business_month INTO month_key
    FROM public.catalog_release_business_month WHERE release_id=NEW.release_id;
  IF month_key IS NULL THEN RETURN NEW; END IF;
  IF category='PRICE_AREA' THEN
    family_key:=jsonb_build_array(NEW.object_id);
  ELSIF category='REGION_PRICE_AREA_BINDING' AND NEW.schema_version='2.0.0' THEN
    SELECT jsonb_build_array(binding.region_object_id,binding.coverage_type)
      INTO family_key FROM public.region_price_area_binding_v2 binding
    WHERE binding.release_id=NEW.release_id;
  ELSE
    RETURN NEW;
  END IF;
  IF family_key IS NULL THEN
    RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_FAMILY_UNRESOLVED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(
    category,release_scope,release_owner,month_key,family_key)::text,0));
  IF EXISTS (
    SELECT 1 FROM public.catalog_release prior
    JOIN public.catalog_object prior_object ON prior_object.object_id=prior.object_id
    JOIN public.catalog_release_business_month prior_month
      ON prior_month.release_id=prior.release_id
    LEFT JOIN public.price_area prior_area ON prior_area.release_id=prior.release_id
    LEFT JOIN public.region_price_area_binding_v2 prior_binding
      ON prior_binding.release_id=prior.release_id
    LEFT JOIN public.tou_plan_v3 prior_v3 ON prior_v3.release_id=prior.release_id
    LEFT JOIN public.tou_plan_v4 prior_v4 ON prior_v4.release_id=prior.release_id
    WHERE prior.status='PUBLISHED' AND prior.release_id<>NEW.release_id
      AND prior_object.category_code=category
      AND prior_object.scope_type=release_scope
      AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
      AND prior_month.business_month=month_key
      AND (
        (category='PRICE_AREA' AND prior.object_id=NEW.object_id
          AND NOT EXISTS (SELECT 1 FROM public.catalog_current_absence gap
            WHERE gap.category_code='PRICE_AREA' AND gap.reason='STOPPED'
              AND gap.scope_type=release_scope
              AND gap.owner_oem_id IS NOT DISTINCT FROM release_owner
              AND gap.business_key=jsonb_build_object(
                'priceAreaCode',prior_area.price_area_code)
              AND gap.valid_from<=NEW.valid_from
              AND NEW.published_at>gap.deleted_at))
        OR (category='REGION_PRICE_AREA_BINDING'
          AND prior.schema_version='2.0.0'
          AND jsonb_build_array(prior_binding.region_object_id,prior_binding.coverage_type)
            =family_key
          AND NOT EXISTS (SELECT 1 FROM public.catalog_current_absence gap
            WHERE gap.category_code='REGION_PRICE_AREA_BINDING'
              AND gap.reason='STOPPED' AND gap.scope_type=release_scope
              AND gap.owner_oem_id IS NOT DISTINCT FROM release_owner
              AND gap.business_key=jsonb_build_object(
                'regionObjectId',prior_binding.region_object_id,
                'coverageType',prior_binding.coverage_type)
              AND gap.valid_from<=NEW.valid_from
              AND NEW.published_at>gap.deleted_at))

      )
  ) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_FORMAL_BUSINESS_MONTH_CONFLICT';
  END IF;
  RETURN NEW;
END;
$$;

-- Status downgrade remains an exact owned-deletion internal operation.
-- Publication no longer adds another schema/month policy here.
CREATE OR REPLACE FUNCTION public.catalog_tou_family_publish_lock_country()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.schema_version NOT IN ('3.0.0','4.0.0') OR OLD.status<>'PUBLISHED'
    OR NEW.status<>'INACTIVE' OR NOT EXISTS(SELECT 1 FROM public.catalog_object
      WHERE object_id=NEW.object_id AND category_code='TOU_PLAN') THEN RETURN NEW; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.catalog_tou_exact_delete_ticket ticket
    WHERE ticket.transaction_id=txid_current()
      AND ticket.release_id=OLD.release_id AND ticket.object_id=OLD.object_id) THEN
    RAISE EXCEPTION USING MESSAGE='TOU_CURRENT_EXACT_DELETE_REQUIRED';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.catalog_retail_tou_publish_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE category text; object_scope text; object_owner uuid;
  payload public.retail_tou_tariff%ROWTYPE;
  month_start text; month_end text; area_country text;
BEGIN
  IF OLD.status<>'DRAFT' OR NEW.status<>'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id INTO category,object_scope,object_owner
    FROM public.catalog_object WHERE object_id=NEW.object_id;
  IF category<>'RETAIL_TOU_TARIFF' THEN RETURN NEW; END IF;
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

-- Stopping a retail segment is not a permanent-delete protection. Reuse the
-- same exact owned-row action for PUBLISHED and explicitly stopped records;
-- never widen this action into a price-area or shared-reference deletion.
GRANT SELECT,UPDATE ON public.catalog_formal_data_revision TO yhcpower_catalog_delete_owner;
CREATE OR REPLACE FUNCTION public.catalog_retail_tou_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; rates jsonb; sources jsonb; refs jsonb; snapshot jsonb; boundary jsonb;
BEGIN
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
    to_jsonb(price) AS price_data INTO target
  FROM public.catalog_release release
  JOIN public.catalog_object object USING(object_id)
  JOIN public.retail_tou_tariff price USING(release_id)
  WHERE release.release_id=target_release_id AND release.status IN ('PUBLISHED','INACTIVE')
    AND release.schema_version='1.0.0' AND object.category_code='RETAIL_TOU_TARIFF';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(rate) ORDER BY rate.tier_code),'[]'::jsonb)
    INTO rates FROM public.retail_tou_rate rate WHERE rate.release_id=target_release_id;
  SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb)
    INTO sources FROM public.catalog_release_source source WHERE source.release_id=target_release_id;
  SELECT to_jsonb(month) INTO boundary FROM public.catalog_release_business_month month
    WHERE month.release_id=target_release_id;
  refs:=jsonb_build_object(
    'reviewRelease',(SELECT count(*) FROM public.catalog_review_publication_release WHERE release_id=target_release_id),
    'reviewCandidate',(SELECT count(*) FROM public.catalog_review_publication_candidate WHERE release_id=target_release_id));
  snapshot:=jsonb_build_object('release',to_jsonb(target),'rates',rates,'sources',sources,
    'references',refs,'businessBoundary',boundary);
  RETURN jsonb_build_object('targetReleaseId',target_release_id,'targetObjectId',target.object_id,
    'countryCode',target.price_data->>'country_code','priceAreaObjectId',target.price_data->>'price_area_object_id',
    'billingPeriod',target.price_data->>'billing_period','usePurpose',target.price_data->>'use_purpose',
    'voltageBand',target.price_data->>'voltage_band','rateCount',jsonb_array_length(rates),
    'references',refs,'businessBoundary',boundary,'fingerprint',md5(snapshot::text));
END;
$$;

CREATE OR REPLACE FUNCTION public.catalog_delete_retail_tou_exact(
  target_release_id uuid,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; preview jsonb; deletion_id uuid;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REQUIRES_READ_COMMITTED';
  END IF;
  -- Same lock order as publication/stop: revision, then the selected rows.
  PERFORM revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE;
  SELECT release.object_id,release.status,price.price_area_object_id,price.billing_period,
    price.use_purpose,price.voltage_band INTO target
  FROM public.catalog_release release JOIN public.catalog_object object USING(object_id)
  JOIN public.retail_tou_tariff price USING(release_id)
  WHERE release.release_id=target_release_id AND release.status IN ('PUBLISHED','INACTIVE')
    AND release.schema_version='1.0.0' AND object.category_code='RETAIL_TOU_TARIFF';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(
    'RETAIL_TOU_TARIFF',target.price_area_object_id,target.billing_period,target.use_purpose,target.voltage_band)::text,0));
  PERFORM object_id FROM public.catalog_object WHERE object_id=target.object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=target_release_id FOR UPDATE;
  PERFORM release_id,tier_code FROM public.retail_tou_rate
    WHERE release_id=target_release_id ORDER BY tier_code FOR UPDATE;
  PERFORM release_id,source_id FROM public.catalog_release_source
    WHERE release_id=target_release_id ORDER BY source_id FOR UPDATE;
  preview:=public.catalog_retail_tou_delete_preview(target_release_id);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  INSERT INTO public.catalog_retail_tou_delete_ticket(transaction_id,release_id,object_id)
    VALUES(txid_current(),target_release_id,target.object_id);
  IF target.status='PUBLISHED' THEN
    UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=target_release_id;
  END IF;
  DELETE FROM public.catalog_review_publication_release WHERE release_id=target_release_id;
  DELETE FROM public.catalog_review_publication_candidate WHERE release_id=target_release_id;
  DELETE FROM public.retail_tou_rate WHERE release_id=target_release_id;
  DELETE FROM public.retail_tou_tariff WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release_source WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release WHERE release_id=target_release_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.catalog_object object WHERE object.object_id=target.object_id
    AND NOT EXISTS(SELECT 1 FROM public.catalog_release release WHERE release.object_id=object.object_id);
  DELETE FROM public.catalog_retail_tou_delete_ticket
    WHERE transaction_id=txid_current() AND release_id=target_release_id;
  deletion_id:=gen_random_uuid();
  INSERT INTO public.catalog_retail_tou_delete_audit
    (deletion_id,target_release_id,target_object_id,selection_fingerprint,deleted_by)
    VALUES(deletion_id,target_release_id,target.object_id,expected_fingerprint,actor_id);
  PERFORM * FROM public.bump_catalog_ui_generation(ARRAY['retail-tou-tariffs']::text[]);
  RETURN jsonb_build_object('status','DELETED','targetReleaseId',target_release_id,
    'targetObjectId',target.object_id,'deletionId',deletion_id);
END;
$$;
-- Both existing TOU storage formats use the same owned-row delete. Shared
-- area/price references are informational, not prerequisites or cascade roots.
CREATE FUNCTION public.catalog_tou_owned_delete_preview(selected_release_id uuid,selected_schema text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; periods jsonb; sources jsonb; boundary jsonb; refs jsonb; snapshot jsonb;
BEGIN
  SELECT release.*,object.scope_type,object.owner_oem_id,
    COALESCE(to_jsonb(plan),to_jsonb(exact)) AS payload INTO target
  FROM public.catalog_release release JOIN public.catalog_object object USING(object_id)
  LEFT JOIN public.tou_plan_v3 plan USING(release_id)
  LEFT JOIN public.tou_plan_v4 exact USING(release_id)
  WHERE release.release_id=selected_release_id AND object.category_code='TOU_PLAN'
    AND release.status IN ('PUBLISHED','INACTIVE') AND release.schema_version=selected_schema
    AND ((selected_schema='3.0.0' AND plan.release_id IS NOT NULL)
      OR (selected_schema='4.0.0' AND exact.release_id IS NOT NULL));
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF selected_schema='3.0.0' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(period) ORDER BY period.period_order),'[]'::jsonb)
      INTO periods FROM public.tou_period_v3 period WHERE period.release_id=selected_release_id;
  ELSE
    SELECT coalesce(jsonb_agg(to_jsonb(period) ORDER BY period.period_order),'[]'::jsonb)
      INTO periods FROM public.tou_period_v4 period WHERE period.release_id=selected_release_id;
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb)
    INTO sources FROM public.catalog_release_source source WHERE source.release_id=selected_release_id;
  SELECT to_jsonb(month) INTO boundary FROM public.catalog_release_business_month month
    WHERE month.release_id=selected_release_id;
  refs:=jsonb_build_object(
    'proxyTariffV3',(SELECT count(*) FROM public.proxy_tariff_v3 WHERE tou_plan_release_id=selected_release_id),
    'reviewRelease',(SELECT count(*) FROM public.catalog_review_publication_release WHERE release_id=selected_release_id),
    'reviewCandidate',(SELECT count(*) FROM public.catalog_review_publication_candidate WHERE release_id=selected_release_id));
  snapshot:=jsonb_build_object('target',to_jsonb(target),'periods',periods,'sources',sources,
    'businessBoundary',boundary,'references',refs);
  RETURN jsonb_build_object('targetReleaseId',selected_release_id,'targetObjectId',target.object_id,
    'scopeType',target.scope_type,'ownerOemId',target.owner_oem_id,
    'sourcePriceAreaObjectId',target.payload->>'price_area_object_id',
    'targetPriceAreaObjectId',target.payload->>'price_area_object_id',
    'schemaVersion',selected_schema,'status',target.status,'periodCount',jsonb_array_length(periods),
    'businessBoundary',boundary,'references',refs,'dependencies','[]'::jsonb,
    'blocked',false,'blockedReasons','[]'::jsonb,'fingerprint',md5(snapshot::text));
END;
$$;
ALTER FUNCTION public.catalog_tou_owned_delete_preview(uuid,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_owned_delete_preview(uuid,text) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_tou_owned_delete_preview(uuid,text) TO yhcpower_catalog_delete_owner;
CREATE OR REPLACE FUNCTION public.catalog_tou_current_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT public.catalog_tou_owned_delete_preview(target_release_id,'3.0.0');
$$;
CREATE OR REPLACE FUNCTION public.catalog_tou_v4_current_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT public.catalog_tou_owned_delete_preview(target_release_id,'4.0.0');
$$;

CREATE FUNCTION public.catalog_delete_tou_owned_exact(
  selected_release_id uuid,selected_schema text,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; preview jsonb; deletion_id uuid;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REQUIRES_READ_COMMITTED';
  END IF;
  PERFORM revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE;
  SELECT release.object_id,release.status INTO target
    FROM public.catalog_release release JOIN public.catalog_object object USING(object_id)
    WHERE release.release_id=selected_release_id AND object.category_code='TOU_PLAN'
      AND release.schema_version=selected_schema AND release.status IN ('PUBLISHED','INACTIVE');
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  PERFORM object_id FROM public.catalog_object WHERE object_id=target.object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=selected_release_id FOR UPDATE;
  PERFORM release_id,source_id FROM public.catalog_release_source
    WHERE release_id=selected_release_id ORDER BY source_id FOR UPDATE;
  preview:=public.catalog_tou_owned_delete_preview(selected_release_id,selected_schema);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  INSERT INTO public.catalog_tou_exact_delete_ticket(transaction_id,release_id,object_id)
    VALUES(txid_current(),selected_release_id,target.object_id);
  IF target.status='PUBLISHED' THEN
    UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=selected_release_id;
  END IF;
  DELETE FROM public.catalog_review_publication_release WHERE release_id=selected_release_id;
  DELETE FROM public.catalog_review_publication_candidate WHERE release_id=selected_release_id;
  IF selected_schema='3.0.0' THEN
    DELETE FROM public.tou_period_v3 WHERE release_id=selected_release_id;
    DELETE FROM public.tou_plan_v3 WHERE release_id=selected_release_id;
  ELSE
    DELETE FROM public.tou_period_v4 WHERE release_id=selected_release_id;
    DELETE FROM public.tou_plan_v4 WHERE release_id=selected_release_id;
  END IF;
  DELETE FROM public.tou_v4_boundary WHERE target_release_id=selected_release_id;
  DELETE FROM public.catalog_release_source WHERE release_id=selected_release_id;
  DELETE FROM public.catalog_release WHERE release_id=selected_release_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.catalog_object object WHERE object.object_id=target.object_id
    AND NOT EXISTS(SELECT 1 FROM public.catalog_release release WHERE release.object_id=object.object_id);
  DELETE FROM public.catalog_tou_exact_delete_ticket
    WHERE transaction_id=txid_current() AND release_id=selected_release_id;
  deletion_id:=gen_random_uuid();
  IF selected_schema='3.0.0' THEN
    INSERT INTO public.catalog_tou_current_delete_audit
      (deletion_id,target_release_id,target_object_id,source_price_area_object_id,selection_fingerprint,deleted_by)
      VALUES(deletion_id,selected_release_id,target.object_id,
        (preview->>'sourcePriceAreaObjectId')::uuid,expected_fingerprint,actor_id);
  ELSE
    INSERT INTO public.catalog_tou_v4_delete_audit
      (deletion_id,target_release_id,target_object_id,dependent_release_ids,selection_fingerprint,deleted_by)
      VALUES(deletion_id,selected_release_id,target.object_id,ARRAY[]::uuid[],expected_fingerprint,actor_id);
  END IF;
  PERFORM * FROM public.bump_catalog_ui_generation(ARRAY['tou-plans']::text[]);
  RETURN jsonb_build_object('status','DELETED','targetReleaseId',selected_release_id,
    'targetObjectId',target.object_id,'deletionId',deletion_id,'dependentReleaseIds','[]'::jsonb);
END;
$$;
ALTER FUNCTION public.catalog_delete_tou_owned_exact(uuid,text,text,uuid) OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_delete_tou_owned_exact(uuid,text,text,uuid) FROM PUBLIC,yhcpower_runtime,yhcpower_app;
CREATE OR REPLACE FUNCTION public.catalog_delete_tou_current_exact(
  target_release_id uuid,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT public.catalog_delete_tou_owned_exact(target_release_id,'3.0.0',expected_fingerprint,actor_id);
$$;
CREATE OR REPLACE FUNCTION public.catalog_delete_tou_v4_current_exact(
  target_release_id uuid,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT public.catalog_delete_tou_owned_exact(target_release_id,'4.0.0',expected_fingerprint,actor_id);
$$;

-- A monthly stop updates the selected segment's explicit boundary. It does
-- not produce a second event-based supply path or read the server calendar.
CREATE FUNCTION public.catalog_tou_owned_stop_preview(selected_release_id uuid,selected_schema text,effective_month text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE preview jsonb; boundary jsonb;
BEGIN
  IF effective_month IS NULL OR effective_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    OR left(effective_month,4)='0000' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_INVALID_MONTH';
  END IF;
  preview:=public.catalog_tou_owned_delete_preview(selected_release_id,selected_schema);
  IF preview IS NULL THEN RETURN NULL; END IF;
  boundary:=preview->'businessBoundary';
  IF boundary IS NULL OR boundary->>'business_month' IS NULL THEN
    RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_REQUIRED';
  END IF;
  IF effective_month<boundary->>'business_month'
    OR (boundary->>'business_end_month' IS NOT NULL AND effective_month>=boundary->>'business_end_month') THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_TARGET_NOT_CURRENT';
  END IF;
  IF boundary->>'stopped_from_month' IS NOT NULL AND effective_month>=boundary->>'stopped_from_month' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_ALREADY_EXISTS';
  END IF;
  RETURN preview || jsonb_build_object('effectiveMonth',effective_month,'fingerprint',
    md5(jsonb_build_array(preview->>'fingerprint',effective_month)::text));
END;
$$;
ALTER FUNCTION public.catalog_tou_owned_stop_preview(uuid,text,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_owned_stop_preview(uuid,text,text) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_tou_owned_stop_preview(uuid,text,text) TO yhcpower_catalog_delete_owner;
CREATE OR REPLACE FUNCTION public.catalog_tou_monthly_stop_preview(selected_release_id uuid,effective_month text)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT public.catalog_tou_owned_stop_preview(selected_release_id,'3.0.0',effective_month);
$$;
CREATE OR REPLACE FUNCTION public.catalog_tou_v4_monthly_stop_preview(selected_release_id uuid,effective_month text)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT public.catalog_tou_owned_stop_preview(selected_release_id,'4.0.0',effective_month);
$$;
GRANT SELECT,UPDATE ON public.catalog_release_business_month TO yhcpower_catalog_delete_owner;
CREATE FUNCTION public.catalog_stop_tou_owned_monthly(
  selected_release_id uuid,selected_schema text,effective_month text,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE preview jsonb;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REQUIRES_READ_COMMITTED';
  END IF;
  PERFORM revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=selected_release_id
    AND schema_version=selected_schema AND status IN ('PUBLISHED','INACTIVE') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_TARGET_NOT_PUBLISHED'; END IF;
  preview:=public.catalog_tou_owned_stop_preview(selected_release_id,selected_schema,effective_month);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_SELECTION_CHANGED';
  END IF;
  UPDATE public.catalog_release_business_month SET stopped_from_month=effective_month,
    stopped_by=actor_id,stopped_at=statement_timestamp()
    WHERE release_id=selected_release_id;
  PERFORM * FROM public.bump_catalog_ui_generation(ARRAY['tou-plans']::text[]);
  RETURN jsonb_build_object('targetReleaseId',selected_release_id,
    'sourcePriceAreaObjectId',preview->>'sourcePriceAreaObjectId',
    'effectiveMonth',effective_month,'status','STOPPED');
END;
$$;
ALTER FUNCTION public.catalog_stop_tou_owned_monthly(uuid,text,text,text,uuid) OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_stop_tou_owned_monthly(uuid,text,text,text,uuid) FROM PUBLIC,yhcpower_runtime,yhcpower_app;
CREATE OR REPLACE FUNCTION public.catalog_stop_tou_monthly(
  selected_release_id uuid,effective_month text,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT public.catalog_stop_tou_owned_monthly(selected_release_id,'3.0.0',effective_month,expected_fingerprint,actor_id);
$$;
CREATE OR REPLACE FUNCTION public.catalog_stop_tou_v4_monthly(
  selected_release_id uuid,effective_month text,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT public.catalog_stop_tou_owned_monthly(selected_release_id,'4.0.0',effective_month,expected_fingerprint,actor_id);
$$;
ALTER FUNCTION public.catalog_stop_tou_monthly(uuid,text,text,uuid) OWNER TO yhcpower_catalog_delete_owner;
ALTER FUNCTION public.catalog_stop_tou_v4_monthly(uuid,text,text,uuid) OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_stop_tou_monthly(uuid,text,text,uuid),
  public.catalog_stop_tou_v4_monthly(uuid,text,text,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_stop_tou_monthly(uuid,text,text,uuid),
  public.catalog_stop_tou_v4_monthly(uuid,text,text,uuid) TO yhcpower_app;

-- The existing Proxy action owns one selected price release, not every
CREATE OR REPLACE FUNCTION public.catalog_reference_live_target_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target_id uuid;
BEGIN
  IF TG_TABLE_NAME='tou_price_area_source' THEN
    target_id:=NEW.source_price_area_object_id;
    IF NOT EXISTS (SELECT 1 FROM public.catalog_object object
      WHERE object.object_id=target_id AND object.category_code='PRICE_AREA') THEN
      RAISE EXCEPTION USING MESSAGE='CATALOG_REFERENCE_TARGET_MISSING';
    END IF;
  ELSIF TG_TABLE_NAME='proxy_tariff_v22_detail' THEN
    target_id:=NEW.base_release_id;
    IF target_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.catalog_release release WHERE release.release_id=target_id) THEN
      RAISE EXCEPTION USING MESSAGE='CATALOG_REFERENCE_TARGET_MISSING';
    END IF;
  ELSE
    target_id:=NEW.tou_plan_release_id;
    IF target_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.catalog_release release
      JOIN public.catalog_object object USING(object_id)
      WHERE release.release_id=target_id AND object.category_code<>'TOU_PLAN') THEN
      RAISE EXCEPTION USING MESSAGE='CATALOG_REFERENCE_TARGET_MISSING';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_reference_live_target_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_reference_live_target_guard()
  FROM PUBLIC,yhcpower_runtime;

-- The existing Proxy action owns one selected price release, not every
-- version of its object or independent month/classification records.
CREATE OR REPLACE FUNCTION public.catalog_proxy_v22_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; rates jsonb; components jsonb; detail jsonb; sources jsonb;
  boundary jsonb; refs jsonb; snapshot jsonb;
BEGIN
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
    to_jsonb(price) AS price_data INTO target
  FROM public.catalog_release release JOIN public.catalog_object object USING(object_id)
  JOIN public.proxy_tariff_v3 price USING(release_id)
  WHERE release.release_id=target_release_id AND release.status IN ('PUBLISHED','INACTIVE')
    AND object.category_code='PROXY_TARIFF' AND release.schema_version='3.0.0';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(rate) ORDER BY rate.tier_code),'[]'::jsonb)
    INTO rates FROM public.proxy_tariff_rate_v3 rate WHERE rate.release_id=target_release_id;
  SELECT coalesce(jsonb_agg(to_jsonb(component) ORDER BY component.component_code),'[]'::jsonb)
    INTO components FROM public.proxy_tariff_component_v3 component WHERE component.release_id=target_release_id;
  SELECT to_jsonb(row) INTO detail FROM public.proxy_tariff_v22_detail row WHERE row.release_id=target_release_id;
  SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb)
    INTO sources FROM public.catalog_release_source source WHERE source.release_id=target_release_id;
  SELECT to_jsonb(month) INTO boundary FROM public.catalog_release_business_month month WHERE month.release_id=target_release_id;
  refs:=jsonb_build_object(
    'reviewRelease',(SELECT count(*) FROM public.catalog_review_publication_release WHERE release_id=target_release_id),
    'reviewCandidate',(SELECT count(*) FROM public.catalog_review_publication_candidate WHERE release_id=target_release_id),
    'draftReferences',(SELECT count(*) FROM public.proxy_tariff_v22_detail WHERE base_release_id=target_release_id));
  snapshot:=jsonb_build_object('release',to_jsonb(target),'rates',rates,'components',components,
    'detail',detail,'sources',sources,'businessBoundary',boundary,'references',refs);
  RETURN jsonb_build_object('targetReleaseId',target_release_id,'targetObjectId',target.object_id,
    'releaseIds',jsonb_build_array(target_release_id),'objectIds',jsonb_build_array(target.object_id),
    'formalCount',1,'draftCount',0,'v22Only',detail IS NOT NULL,'blocked',false,
    'references',refs,'snapshot',snapshot,'fingerprint',md5(snapshot::text));
END;
$$;
ALTER FUNCTION public.catalog_proxy_v22_delete_preview(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_proxy_v22_delete_preview(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_proxy_v22_delete_preview(uuid) TO yhcpower_catalog_delete_owner;

CREATE OR REPLACE FUNCTION public.catalog_delete_proxy_v22_exact(
  target_release_id uuid,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; preview jsonb; deletion_id uuid;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REQUIRES_READ_COMMITTED';
  END IF;
  PERFORM revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE;
  SELECT release.object_id,release.status INTO target
    FROM public.catalog_release release JOIN public.catalog_object object USING(object_id)
    WHERE release.release_id=target_release_id AND object.category_code='PROXY_TARIFF'
      AND release.schema_version='3.0.0' AND release.status IN ('PUBLISHED','INACTIVE');
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  PERFORM object_id FROM public.catalog_object WHERE object_id=target.object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=target_release_id FOR UPDATE;
  PERFORM release_id FROM public.proxy_tariff_v3 WHERE release_id=target_release_id FOR UPDATE;
  PERFORM release_id FROM public.proxy_tariff_v22_detail WHERE release_id=target_release_id FOR UPDATE;
  PERFORM release_id,tier_code FROM public.proxy_tariff_rate_v3
    WHERE release_id=target_release_id ORDER BY tier_code FOR UPDATE;
  PERFORM release_id,component_code FROM public.proxy_tariff_component_v3
    WHERE release_id=target_release_id ORDER BY component_code FOR UPDATE;
  PERFORM release_id,source_id FROM public.catalog_release_source
    WHERE release_id=target_release_id ORDER BY source_id FOR UPDATE;
  preview:=public.catalog_proxy_v22_delete_preview(target_release_id);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  INSERT INTO public.catalog_proxy_v22_delete_ticket(transaction_id,release_id,object_id)
    VALUES(txid_current(),target_release_id,target.object_id);
  IF target.status='PUBLISHED' THEN
    UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=target_release_id;
  END IF;
  DELETE FROM public.catalog_review_publication_release WHERE release_id=target_release_id;
  DELETE FROM public.catalog_review_publication_candidate WHERE release_id=target_release_id;
  DELETE FROM public.proxy_tariff_rate_v3 WHERE release_id=target_release_id;
  DELETE FROM public.proxy_tariff_component_v3 WHERE release_id=target_release_id;
  DELETE FROM public.proxy_tariff_v22_detail WHERE release_id=target_release_id;
  DELETE FROM public.proxy_tariff_v3 WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release_source WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release WHERE release_id=target_release_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.catalog_object object WHERE object.object_id=target.object_id
    AND NOT EXISTS(SELECT 1 FROM public.catalog_release release WHERE release.object_id=object.object_id);
  DELETE FROM public.catalog_proxy_v22_delete_ticket
    WHERE transaction_id=txid_current() AND release_id=target_release_id;
  deletion_id:=gen_random_uuid();
  INSERT INTO public.catalog_proxy_v22_delete_audit
    (deletion_id,target_release_id,deleted_release_ids,deleted_object_ids,selection_fingerprint,deleted_by)
    VALUES(deletion_id,target_release_id,ARRAY[target_release_id],ARRAY[target.object_id],expected_fingerprint,actor_id);
  PERFORM * FROM public.bump_catalog_ui_generation(ARRAY['proxy-tariffs']::text[]);
  RETURN jsonb_build_object('status','DELETED','releaseIds',jsonb_build_array(target_release_id),
    'objectIds',jsonb_build_array(target.object_id),'deletionId',deletion_id);
END;
$$;
ALTER FUNCTION public.catalog_delete_proxy_v22_exact(uuid,text,uuid) OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_delete_proxy_v22_exact(uuid,text,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_delete_proxy_v22_exact(uuid,text,uuid) TO yhcpower_app;

-- Mutable maintenance ownership only. Business values remain exclusively in
-- catalog_release plus the existing module-owned DRAFT payload tables.
CREATE TABLE public.catalog_maintenance_draft_group (
  group_id uuid PRIMARY KEY,
  catalog_type text NOT NULL CHECK (catalog_type IN ('tou-plans','proxy-tariffs','retail-tou-tariffs')),
  operation text NOT NULL DEFAULT 'UPDATE' CHECK (operation IN ('UPDATE','CREATE')),
  country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  business_month text NOT NULL CHECK (business_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  range_request jsonb NOT NULL CHECK (jsonb_typeof(range_request)='object'),
  resolved_price_area_object_ids uuid[] NOT NULL,
  draft_revision bigint NOT NULL CHECK (draft_revision>=1),
  created_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL,
  updated_by uuid NOT NULL
);
CREATE TABLE public.catalog_maintenance_draft_member (
  group_id uuid NOT NULL REFERENCES public.catalog_maintenance_draft_group(group_id) ON DELETE CASCADE,
  -- No source FK: deleting a formal value must not be blocked by a draft.
  source_release_id uuid,
  draft_release_id uuid NOT NULL UNIQUE REFERENCES public.catalog_release(release_id) ON DELETE CASCADE,
  PRIMARY KEY(group_id,draft_release_id),
  UNIQUE(group_id,source_release_id)
);
ALTER TABLE public.catalog_maintenance_draft_group OWNER TO yhcpower_app;
ALTER TABLE public.catalog_maintenance_draft_member OWNER TO yhcpower_app;
REVOKE ALL ON public.catalog_maintenance_draft_group,public.catalog_maintenance_draft_member FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.catalog_maintenance_draft_group,public.catalog_maintenance_draft_member TO yhcpower_runtime;

UPDATE public.catalog_formal_data_revision SET revision=revision+1,
  source_updated_at=statement_timestamp() WHERE singleton=true;

INSERT INTO public.schema_migration(version) VALUES ('000039_catalog_monthly_maintenance');
COMMIT;
