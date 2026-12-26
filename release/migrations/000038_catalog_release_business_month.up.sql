BEGIN;

-- One business-month attribute of one release, not a second candidate or
-- publication lifecycle. Keep the already published valid_from identity intact.
CREATE TABLE public.catalog_release_business_month (
  release_id uuid PRIMARY KEY REFERENCES public.catalog_release(release_id) ON DELETE CASCADE,
  business_month text NOT NULL
    CHECK (business_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
ALTER TABLE public.catalog_release_business_month OWNER TO yhcpower_app;
REVOKE ALL ON public.catalog_release_business_month FROM PUBLIC,yhcpower_runtime;
GRANT SELECT ON public.catalog_release_business_month TO yhcpower_runtime;

-- Backfill is deliberately restricted to the audited old country identity.
-- UTC previous-month-end 16:00 means CN; 17:00 means VN. A UTC month start
-- already names its month without a country-dependent conversion. Any other
-- historic shape/country combination stops the migration for source review.
CREATE TEMP TABLE catalog_business_month_backfill ON COMMIT DROP AS
SELECT release.release_id,
  CASE
    WHEN date_trunc('second',release.valid_from)=release.valid_from
      AND extract(day FROM release.valid_from AT TIME ZONE 'UTC')=1
      AND to_char(release.valid_from AT TIME ZONE 'UTC','HH24:MI:SS')='00:00:00'
      THEN to_char(release.valid_from AT TIME ZONE 'UTC','YYYY-MM')
    WHEN date_trunc('second',release.valid_from)=release.valid_from
      AND country.country_code='CN'
      AND extract(day FROM (release.valid_from AT TIME ZONE 'UTC') + interval '1 day')=1
      AND to_char(release.valid_from AT TIME ZONE 'UTC','HH24:MI:SS')='16:00:00'
      THEN to_char((release.valid_from AT TIME ZONE 'UTC') + interval '1 day','YYYY-MM')
    WHEN date_trunc('second',release.valid_from)=release.valid_from
      AND country.country_code='VN'
      AND extract(day FROM (release.valid_from AT TIME ZONE 'UTC') + interval '1 day')=1
      AND to_char(release.valid_from AT TIME ZONE 'UTC','HH24:MI:SS')='17:00:00'
      THEN to_char((release.valid_from AT TIME ZONE 'UTC') + interval '1 day','YYYY-MM')
    ELSE NULL
  END AS business_month
FROM public.catalog_release release
JOIN public.catalog_object object ON object.object_id=release.object_id
LEFT JOIN public.price_area area ON area.release_id=release.release_id
LEFT JOIN public.region_price_area_binding_v2 binding
  ON binding.release_id=release.release_id
LEFT JOIN public.tou_plan_v3 tou_v3 ON tou_v3.release_id=release.release_id
LEFT JOIN public.tou_plan_v4 tou_v4 ON tou_v4.release_id=release.release_id
LEFT JOIN public.catalog_price_area_country country
  ON country.price_area_object_id=COALESCE(
    CASE WHEN area.release_id IS NOT NULL THEN release.object_id END,
    binding.price_area_object_id,tou_v3.price_area_object_id,
    tou_v4.price_area_object_id)
WHERE release.status IN ('PUBLISHED','INACTIVE')
  AND (object.category_code='PRICE_AREA'
    OR (object.category_code='REGION_PRICE_AREA_BINDING'
      AND release.schema_version='2.0.0')
    OR (object.category_code='TOU_PLAN'
      AND release.schema_version IN ('3.0.0','4.0.0')));

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_temp.catalog_business_month_backfill
    WHERE business_month IS NULL) THEN
    RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_BACKFILL_UNRESOLVED';
  END IF;
END $$;
INSERT INTO public.catalog_release_business_month(release_id,business_month)
SELECT release_id,business_month FROM pg_temp.catalog_business_month_backfill;

-- The backfill changes the formal snapshot projected into distribution
-- packages without updating catalog_release. Advance its existing revision
-- once in this transaction so an already READY package cannot remain current.
DO $$ BEGIN
  UPDATE public.catalog_formal_data_revision
    SET revision=revision+1,source_updated_at=statement_timestamp()
    WHERE singleton=true;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE='FORMAL_REVISION_UNAVAILABLE';
  END IF;
END $$;

CREATE FUNCTION public.catalog_release_business_month_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE current_status text;
BEGIN
  IF TG_OP='UPDATE' AND NEW.release_id<>OLD.release_id THEN
    RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_IMMUTABLE';
  END IF;
  SELECT status INTO current_status FROM public.catalog_release
  WHERE release_id=CASE WHEN TG_OP='DELETE' THEN OLD.release_id ELSE NEW.release_id END
  FOR UPDATE;
  IF TG_OP='INSERT' THEN
    IF current_status<>'DRAFT' THEN
      RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_DRAFT_REQUIRED';
    END IF;
    RETURN NEW;
  END IF;
  IF current_status IN ('PUBLISHED','INACTIVE') THEN
    RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_IMMUTABLE';
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;
$$;
ALTER FUNCTION public.catalog_release_business_month_guard() OWNER TO yhcpower_app;
CREATE TRIGGER catalog_release_business_month_guard_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON public.catalog_release_business_month
  FOR EACH ROW EXECUTE FUNCTION public.catalog_release_business_month_guard();

CREATE FUNCTION public.catalog_release_business_month_required()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE category text; month_key text; monthly boolean;
BEGIN
  IF OLD.status<>'DRAFT' OR NEW.status<>'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code INTO category FROM public.catalog_object WHERE object_id=NEW.object_id;
  monthly:=(category='PRICE_AREA'
    OR (category='REGION_PRICE_AREA_BINDING' AND NEW.schema_version='2.0.0')
    OR (category='TOU_PLAN' AND NEW.schema_version IN ('3.0.0','4.0.0')));
  IF NOT monthly THEN RETURN NEW; END IF;
  SELECT business_month INTO month_key FROM public.catalog_release_business_month
    WHERE release_id=NEW.release_id;
  IF month_key IS NULL THEN
    RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_REQUIRED';
  END IF;
  IF NEW.valid_from<>((month_key||'-01 00:00:00')::timestamp AT TIME ZONE 'UTC')
    OR (NEW.valid_to IS NOT NULL AND NEW.valid_to AT TIME ZONE 'UTC'
      <>date_trunc('month',NEW.valid_to AT TIME ZONE 'UTC')) THEN
    RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_BOUNDARY_REQUIRED';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_release_business_month_required() OWNER TO yhcpower_app;
CREATE TRIGGER catalog_release_business_month_required_trigger
  BEFORE UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_release_business_month_required();

-- The older guards compare timestamp offsets or a particular national time
-- zone. Preserve them as defence in depth, but make the explicit business
-- month the final unique formal key for every current monthly family.
CREATE FUNCTION public.catalog_monthly_formal_identity_guard()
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
  ELSIF category='TOU_PLAN' AND NEW.schema_version='3.0.0' THEN
    SELECT plan.price_area_object_id INTO source_area
    FROM public.tou_plan_v3 plan WHERE plan.release_id=NEW.release_id;
    -- Lock the whole area/month: a base table conflicts with every exception.
    family_key:=jsonb_build_array(source_area,'3.0.0');
  ELSIF category='TOU_PLAN' AND NEW.schema_version='4.0.0' THEN
    SELECT jsonb_build_array(plan.price_area_object_id,'4.0.0')
      INTO family_key FROM public.tou_plan_v4 plan
    WHERE plan.release_id=NEW.release_id;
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
        OR (category='TOU_PLAN' AND NEW.schema_version='3.0.0'
          AND prior.schema_version='3.0.0'
          AND prior_v3.price_area_object_id=source_area
          AND NOT EXISTS (SELECT 1 FROM public.catalog_tou_monthly_stop stop
            WHERE stop.target_release_id=prior.release_id
              AND stop.valid_from<=NEW.valid_from
              AND NEW.tou_publish_order>stop.stop_order))
        OR (category='TOU_PLAN' AND NEW.schema_version='4.0.0'
          AND prior.schema_version='4.0.0'
          AND jsonb_build_array(prior_v4.price_area_object_id,prior_v4.user_category,
            prior_v4.user_type,prior_v4.billing_mode,prior_v4.voltage_level)
           = (SELECT jsonb_build_array(plan.price_area_object_id,plan.user_category,
             plan.user_type,plan.billing_mode,plan.voltage_level)
             FROM public.tou_plan_v4 plan WHERE plan.release_id=NEW.release_id)
          AND NOT EXISTS (SELECT 1 FROM public.tou_v4_boundary boundary
            WHERE boundary.target_release_id=prior.release_id
              AND boundary.valid_from<=NEW.valid_from
              AND NEW.tou_publish_order>boundary.event_order))
      )
  ) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_FORMAL_BUSINESS_MONTH_CONFLICT';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_monthly_formal_identity_guard() OWNER TO yhcpower_app;
CREATE TRIGGER a_catalog_monthly_formal_identity_guard_trigger
  BEFORE UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_monthly_formal_identity_guard();

-- Publish order is assigned by the existing catalog_tou_assign trigger.
-- Alphabetic trigger order must run the month conflict check after that value
-- exists, otherwise stop-then-republish is rejected before the stop is seen.
ALTER TRIGGER a_catalog_monthly_formal_identity_guard_trigger
  ON public.catalog_release
  RENAME TO z_catalog_monthly_formal_identity_guard_trigger;

-- Country remains an immutable scope identity. An IANA time-zone registry is
-- no longer a prerequisite for publishing a country or its TOU records.
DROP TRIGGER catalog_country_time_zone_publish_trigger ON public.catalog_release;
DROP TRIGGER catalog_a_country_zone_publication_lock_trigger ON public.catalog_release;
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
  ELSIF category='TOU_PLAN' AND NEW.schema_version IN ('3.0.0','4.0.0') THEN
    IF NEW.schema_version='3.0.0' THEN
      SELECT price_area_object_id INTO area_id FROM public.tou_plan_v3
        WHERE release_id=NEW.release_id;
    ELSE
      SELECT price_area_object_id INTO area_id FROM public.tou_plan_v4
        WHERE release_id=NEW.release_id;
    END IF;
    SELECT country_code INTO area_country FROM public.catalog_price_area_country
      WHERE price_area_object_id=area_id;
    IF area_country IS NULL OR (NEW.schema_version='4.0.0' AND area_country<>'CN') THEN
      RAISE EXCEPTION USING MESSAGE='COUNTRY_SCOPE_CONFLICT';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_country_scope_publish_guard_multi_country() OWNER TO yhcpower_app;

-- V3 still has its existing exact-delete ticket and family serialization;
-- replace only the country-zone alignment prerequisite with the explicit
-- business-month guard above.
CREATE OR REPLACE FUNCTION public.catalog_tou_family_publish_lock_country()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE category text; release_scope text; release_owner uuid; source_area uuid;
  month_key text;
BEGIN
  IF NEW.schema_version<>'3.0.0' OR NOT (
    (OLD.status='DRAFT' AND NEW.status='PUBLISHED')
    OR (OLD.status='PUBLISHED' AND NEW.status='INACTIVE')) THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id
    INTO category,release_scope,release_owner
    FROM public.catalog_object WHERE object_id=NEW.object_id;
  IF category<>'TOU_PLAN' THEN RETURN NEW; END IF;
  IF OLD.status='PUBLISHED' AND NEW.status='INACTIVE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.catalog_tou_exact_delete_ticket ticket
      WHERE ticket.transaction_id=txid_current()
        AND ticket.release_id=OLD.release_id AND ticket.object_id=OLD.object_id) THEN
      RAISE EXCEPTION USING MESSAGE='TOU_CURRENT_EXACT_DELETE_REQUIRED';
    END IF;
    RETURN NEW;
  END IF;
  SELECT price_area_object_id INTO source_area FROM public.tou_plan_v3
    WHERE release_id=NEW.release_id;
  IF source_area IS NULL THEN RETURN NEW; END IF;
  SELECT business_month INTO month_key FROM public.catalog_release_business_month
    WHERE release_id=NEW.release_id;
  IF month_key IS NULL THEN RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_REQUIRED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(
    'TOU_PLAN_FAMILY',release_scope,release_owner,source_area,month_key)::text,0));
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_tou_family_publish_lock_country() OWNER TO yhcpower_app;

-- Retain the V4 payload, area, dimension and stop guards, but replace the
-- Shanghai calendar test with the same explicit business month used by V3.
CREATE OR REPLACE FUNCTION public.catalog_tou_v4_publish_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE plan public.tou_plan_v4%ROWTYPE;
  release_scope text; release_owner uuid; month_key text; business_key text;
BEGIN
  IF OLD.status<>'DRAFT' OR NEW.status<>'PUBLISHED'
    OR NEW.schema_version<>'4.0.0' THEN RETURN NEW; END IF;
  IF (SELECT category_code FROM public.catalog_object WHERE object_id=NEW.object_id)
    <>'TOU_PLAN' THEN RETURN NEW; END IF;
  SELECT * INTO plan FROM public.tou_plan_v4 WHERE release_id=NEW.release_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='TOU_PAYLOAD_REQUIRED'; END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_PUBLICATION_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT business_month INTO month_key FROM public.catalog_release_business_month
    WHERE release_id=NEW.release_id;
  IF month_key IS NULL OR NEW.valid_from<>
    ((month_key||'-01 00:00:00')::timestamp AT TIME ZONE 'UTC')
    OR (NEW.valid_to IS NOT NULL AND NEW.valid_to AT TIME ZONE 'UTC'<>
      date_trunc('month',NEW.valid_to AT TIME ZONE 'UTC')) THEN
    RAISE EXCEPTION USING MESSAGE='TOU_V4_MONTH_BOUNDARY_REQUIRED', ERRCODE='23514';
  END IF;
  SELECT scope_type,owner_oem_id INTO release_scope,release_owner
    FROM public.catalog_object WHERE object_id=NEW.object_id;
  IF NOT EXISTS (
    SELECT 1 FROM public.catalog_release area_release
    JOIN public.catalog_object area_object ON area_object.object_id=area_release.object_id
    WHERE area_release.release_id=plan.price_area_release_id
      AND area_release.object_id=plan.price_area_object_id
      AND area_release.status='PUBLISHED' AND area_object.category_code='PRICE_AREA'
      AND area_object.scope_type=release_scope
      AND area_object.owner_oem_id IS NOT DISTINCT FROM release_owner
  ) THEN RAISE EXCEPTION USING MESSAGE='PRICE_AREA_RELEASE_NOT_PUBLISHED'; END IF;
  business_key:=jsonb_build_array('TOU_PLAN_V4',release_scope,release_owner,
    plan.price_area_object_id,month_key,plan.user_category,plan.user_type,
    plan.billing_mode,plan.voltage_level)::text;
  PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
  IF EXISTS (
    SELECT 1 FROM public.tou_plan_v4 prior_plan
    JOIN public.catalog_release prior ON prior.release_id=prior_plan.release_id
    JOIN public.catalog_release_business_month prior_month
      ON prior_month.release_id=prior.release_id
    JOIN public.catalog_object prior_object ON prior_object.object_id=prior.object_id
    WHERE prior.release_id<>NEW.release_id AND prior.status='PUBLISHED'
      AND prior.schema_version='4.0.0' AND prior_object.category_code='TOU_PLAN'
      AND prior_object.scope_type=release_scope
      AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
      AND prior_plan.price_area_object_id=plan.price_area_object_id
      AND prior_month.business_month=month_key
      AND prior_plan.user_category=plan.user_category
      AND prior_plan.user_type=plan.user_type
      AND prior_plan.billing_mode=plan.billing_mode
      AND prior_plan.voltage_level=plan.voltage_level
      AND NOT EXISTS (
        SELECT 1 FROM public.tou_v4_boundary boundary
        WHERE boundary.target_release_id=prior.release_id
          AND boundary.valid_from<=NEW.valid_from
          AND NEW.tou_publish_order>boundary.event_order)
  ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_tou_v4_publish_guard() OWNER TO yhcpower_app;

-- The existing V4 stop/delete boundary table only accepted Shanghai midnight.
-- Both audited legacy CN boundaries and new UTC business-month boundaries are
-- complete month starts; no arbitrary timestamp becomes valid.
ALTER TABLE public.tou_v4_boundary DROP CONSTRAINT tou_v4_boundary_month_ck;
ALTER TABLE public.tou_v4_boundary ADD CONSTRAINT tou_v4_boundary_month_ck CHECK (
  valid_from AT TIME ZONE 'Asia/Shanghai'=
    date_trunc('month',valid_from AT TIME ZONE 'Asia/Shanghai')
  OR valid_from AT TIME ZONE 'UTC'=
    date_trunc('month',valid_from AT TIME ZONE 'UTC'));
ALTER TABLE public.catalog_tou_monthly_stop
  DROP CONSTRAINT catalog_tou_monthly_stop_month_ck;
ALTER TABLE public.catalog_tou_monthly_stop
  ADD CONSTRAINT catalog_tou_monthly_stop_month_ck CHECK (
    valid_from AT TIME ZONE 'Asia/Shanghai'=
      date_trunc('month',valid_from AT TIME ZONE 'Asia/Shanghai')
    OR valid_from AT TIME ZONE 'UTC'=
      date_trunc('month',valid_from AT TIME ZONE 'UTC'));

ALTER FUNCTION public.catalog_tou_current_delete_preview(uuid)
  RENAME TO catalog_tou_current_delete_preview_legacy_month;
CREATE FUNCTION public.catalog_tou_current_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE preview jsonb; target record; aligned boolean;
  valid_to_aligned boolean; refs jsonb;
BEGIN
  preview:=public.catalog_tou_current_delete_preview_legacy_month(target_release_id);
  IF preview IS NULL THEN RETURN NULL; END IF;
  SELECT release.valid_from,release.valid_to,month.business_month
    INTO target FROM public.catalog_release release
    JOIN public.catalog_release_business_month month USING(release_id)
    WHERE release.release_id=target_release_id;
  IF NOT FOUND THEN RETURN preview; END IF;
  aligned:=target.valid_from=
    ((target.business_month||'-01 00:00:00')::timestamp AT TIME ZONE 'UTC')
    OR target.valid_from=
    ((target.business_month||'-01 00:00:00')::timestamp AT TIME ZONE 'Asia/Shanghai');
  valid_to_aligned:=target.valid_to IS NULL
    OR (target.valid_from=
        ((target.business_month||'-01 00:00:00')::timestamp AT TIME ZONE 'UTC')
      AND target.valid_to AT TIME ZONE 'UTC'=
        date_trunc('month',target.valid_to AT TIME ZONE 'UTC'))
    OR (target.valid_from=
        ((target.business_month||'-01 00:00:00')::timestamp AT TIME ZONE 'Asia/Shanghai')
      AND target.valid_to AT TIME ZONE 'Asia/Shanghai'=
        date_trunc('month',target.valid_to AT TIME ZONE 'Asia/Shanghai'));
  refs:=preview->'references';
  preview:=jsonb_set(preview,'{validFromAligned}',to_jsonb(aligned));
  preview:=jsonb_set(preview,'{validToAligned}',to_jsonb(valid_to_aligned));
  RETURN jsonb_set(preview,'{blocked}',to_jsonb(
    NOT aligned OR NOT valid_to_aligned OR
    coalesce((refs->>'reviewRelease')::integer,0)>0 OR
    coalesce((refs->>'reviewCandidate')::integer,0)>0));
END;
$$;
ALTER FUNCTION public.catalog_tou_current_delete_preview(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_current_delete_preview(uuid)
  FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_tou_current_delete_preview(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

ALTER FUNCTION public.catalog_tou_monthly_stop_preview(uuid,text)
  RENAME TO catalog_tou_monthly_stop_preview_legacy_month;
CREATE FUNCTION public.catalog_tou_monthly_stop_preview(
  selected_release_id uuid,effective_month text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE preview jsonb; selected record; stop_from timestamptz;
  not_current boolean; current_stops jsonb;
BEGIN
  preview:=public.catalog_tou_monthly_stop_preview_legacy_month(
    selected_release_id,effective_month);
  IF preview IS NULL THEN RETURN NULL; END IF;
  stop_from:=((effective_month||'-01 00:00:00')::timestamp AT TIME ZONE 'UTC');
  SELECT release.*,object.scope_type,object.owner_oem_id,
    plan.price_area_object_id,month.business_month INTO selected
    FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    JOIN public.tou_plan_v3 plan USING(release_id)
    JOIN public.catalog_release_business_month month USING(release_id)
    WHERE release.release_id=selected_release_id;
  IF NOT FOUND THEN RETURN preview; END IF;
  not_current:=selected.business_month>effective_month
    OR (selected.valid_to IS NOT NULL AND selected.valid_to<=stop_from)
    OR EXISTS (
      SELECT 1 FROM public.tou_plan_v3 plan
      JOIN public.catalog_release release USING(release_id)
      JOIN public.catalog_release_business_month month USING(release_id)
      JOIN public.catalog_object object USING(object_id)
      WHERE plan.price_area_object_id=selected.price_area_object_id
        AND object.category_code='TOU_PLAN' AND object.scope_type=selected.scope_type
        AND object.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
        AND release.schema_version='3.0.0' AND release.status='PUBLISHED'
        AND release.release_id<>selected_release_id
        AND month.business_month<=effective_month
        AND (month.business_month>selected.business_month
          OR (month.business_month=selected.business_month
            AND release.tou_publish_order>selected.tou_publish_order)))
    OR EXISTS (
      SELECT 1 FROM public.catalog_current_absence gap
      WHERE gap.category_code='TOU_PLAN'
        AND gap.business_key->>'sourcePriceAreaObjectId'=
          selected.price_area_object_id::text
        AND gap.scope_type=selected.scope_type
        AND gap.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
        AND gap.valid_from<=stop_from
        AND (gap.valid_to IS NULL OR stop_from<gap.valid_to)
        AND selected.valid_from<gap.valid_from)
    OR EXISTS (
      SELECT 1 FROM public.catalog_tou_monthly_stop stop
      WHERE stop.source_price_area_object_id=selected.price_area_object_id
        AND stop.scope_type=selected.scope_type
        AND stop.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
        AND stop.valid_from<=stop_from
        AND (selected.valid_from<stop.valid_from
          OR selected.tou_publish_order IS NULL
          OR selected.tou_publish_order<stop.stop_order));
  SELECT coalesce(jsonb_agg(to_jsonb(stop) ORDER BY stop.valid_from,stop.stop_order),'[]'::jsonb)
    INTO current_stops FROM public.catalog_tou_monthly_stop stop
    WHERE stop.source_price_area_object_id=selected.price_area_object_id
      AND stop.scope_type=selected.scope_type
      AND stop.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
      AND stop.valid_from<=stop_from;
  preview:=jsonb_set(preview,'{blocked}',to_jsonb(not_current));
  RETURN jsonb_set(preview,'{fingerprint}',to_jsonb(md5(jsonb_build_array(
    preview->>'fingerprint',stop_from,selected.business_month,
    current_stops,not_current)::text)));
END;
$$;
ALTER FUNCTION public.catalog_tou_monthly_stop_preview(uuid,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_monthly_stop_preview(uuid,text)
  FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_tou_monthly_stop_preview(uuid,text)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

CREATE OR REPLACE FUNCTION public.catalog_stop_tou_monthly(
  selected_release_id uuid,effective_month text,
  expected_fingerprint text,actor_id uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE selected record; preview jsonb; stop_from timestamptz; new_stop_id uuid;
BEGIN
  SELECT object.scope_type,object.owner_oem_id,plan.price_area_object_id
    INTO selected FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    JOIN public.tou_plan_v3 plan USING(release_id)
    WHERE release.release_id=selected_release_id AND release.status='PUBLISHED'
      AND release.schema_version='3.0.0' AND object.category_code='TOU_PLAN';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_TARGET_NOT_PUBLISHED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(
    'TOU_PLAN_FAMILY',selected.scope_type,selected.owner_oem_id,
    selected.price_area_object_id)::text,0));
  PERFORM object_id FROM public.catalog_object
    WHERE object_id=selected.price_area_object_id AND category_code='PRICE_AREA'
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_SELECTION_CHANGED'; END IF;
  PERFORM release_id FROM public.catalog_release
    WHERE release_id=selected_release_id AND status='PUBLISHED' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_SELECTION_CHANGED'; END IF;
  preview:=public.catalog_tou_monthly_stop_preview(selected_release_id,effective_month);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_SELECTION_CHANGED';
  END IF;
  IF (preview->>'blocked')::boolean THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_TARGET_NOT_CURRENT';
  END IF;
  stop_from:=((effective_month||'-01 00:00:00')::timestamp AT TIME ZONE 'UTC');
  new_stop_id:=gen_random_uuid();
  INSERT INTO public.catalog_tou_monthly_stop(
    stop_id,target_release_id,source_price_area_object_id,scope_type,
    owner_oem_id,valid_from,stopped_by,stop_order)
  VALUES (new_stop_id,selected_release_id,selected.price_area_object_id,
    selected.scope_type,selected.owner_oem_id,stop_from,actor_id,
    nextval('public.catalog_tou_formal_event_order'));
  PERFORM public.bump_catalog_ui_generation(ARRAY['tou-plans']);
  RETURN jsonb_build_object('stopId',new_stop_id,'targetReleaseId',selected_release_id,
    'sourcePriceAreaObjectId',selected.price_area_object_id,
    'effectiveMonth',effective_month,'status','STOPPED');
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_ALREADY_EXISTS';
END;
$$;

-- Preserve the existing exact-delete dependency snapshot and its fingerprint.
-- Only the old Shanghai alignment test is replaced for a new UTC V4 release.
ALTER FUNCTION public.catalog_tou_v4_current_delete_preview(uuid)
  RENAME TO catalog_tou_v4_current_delete_preview_legacy;
CREATE FUNCTION public.catalog_tou_v4_current_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE preview jsonb; target record; month_key text;
  aligned boolean; valid_to_aligned boolean; cross_area boolean;
BEGIN
  preview:=public.catalog_tou_v4_current_delete_preview_legacy(target_release_id);
  IF preview IS NULL THEN RETURN NULL; END IF;
  SELECT release.valid_from,release.valid_to,month.business_month
    INTO target FROM public.catalog_release release
    JOIN public.catalog_release_business_month month USING(release_id)
    WHERE release.release_id=target_release_id;
  IF NOT FOUND THEN RETURN preview; END IF;
  month_key:=target.business_month;
  aligned:=target.valid_from=
    ((month_key||'-01 00:00:00')::timestamp AT TIME ZONE 'UTC')
    OR target.valid_from=
    ((month_key||'-01 00:00:00')::timestamp AT TIME ZONE 'Asia/Shanghai');
  valid_to_aligned:=target.valid_to IS NULL
    OR (target.valid_from=
        ((month_key||'-01 00:00:00')::timestamp AT TIME ZONE 'UTC')
      AND target.valid_to AT TIME ZONE 'UTC'=
        date_trunc('month',target.valid_to AT TIME ZONE 'UTC'))
    OR (target.valid_from=
        ((month_key||'-01 00:00:00')::timestamp AT TIME ZONE 'Asia/Shanghai')
      AND target.valid_to AT TIME ZONE 'Asia/Shanghai'=
        date_trunc('month',target.valid_to AT TIME ZONE 'Asia/Shanghai'));
  cross_area:=jsonb_array_length(preview->'blockedReasons')>0;
  RETURN jsonb_set(preview,'{blocked}',to_jsonb(
    NOT aligned OR NOT valid_to_aligned OR cross_area));
END;
$$;
ALTER FUNCTION public.catalog_tou_v4_current_delete_preview(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_v4_current_delete_preview(uuid)
  FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_tou_v4_current_delete_preview(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

CREATE OR REPLACE FUNCTION public.catalog_tou_v4_monthly_stop_preview(
  selected_release_id uuid,effective_month text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE selected record; stop_from timestamptz; current_release_id uuid;
  next_formal_start timestamptz; family_releases jsonb; boundaries jsonb;
  blocked boolean; fingerprint text;
BEGIN
  IF effective_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_INVALID_MONTH';
  END IF;
  stop_from:=((effective_month||'-01 00:00:00')::timestamp AT TIME ZONE 'UTC');
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
    plan.price_area_object_id,plan.user_category,plan.user_type,
    plan.billing_mode,plan.voltage_level,month.business_month INTO selected
    FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    JOIN public.tou_plan_v4 plan USING(release_id)
    JOIN public.catalog_release_business_month month USING(release_id)
    WHERE release.release_id=selected_release_id AND release.status='PUBLISHED'
      AND release.schema_version='4.0.0' AND object.category_code='TOU_PLAN';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',release.release_id,
      'validFrom',release.valid_from,'validTo',release.valid_to,
      'businessMonth',month.business_month,
      'publishOrder',release.tou_publish_order,'status',release.status)
      ORDER BY month.business_month,release.tou_publish_order,release.release_id),'[]'::jsonb)
    INTO family_releases FROM public.tou_plan_v4 plan
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_release_business_month month USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    WHERE plan.price_area_object_id=selected.price_area_object_id
      AND plan.user_category=selected.user_category AND plan.user_type=selected.user_type
      AND plan.billing_mode=selected.billing_mode AND plan.voltage_level=selected.voltage_level
      AND object.scope_type=selected.scope_type
      AND object.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
      AND release.schema_version='4.0.0' AND release.status IN ('PUBLISHED','INACTIVE');
  SELECT coalesce(jsonb_agg(to_jsonb(boundary) ORDER BY boundary.valid_from,boundary.event_order),'[]'::jsonb)
    INTO boundaries FROM public.tou_v4_boundary boundary
    WHERE boundary.target_price_area_object_id=selected.price_area_object_id
      AND boundary.scope_type=selected.scope_type
      AND boundary.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
      AND boundary.user_category=selected.user_category
      AND boundary.user_type=selected.user_type
      AND boundary.billing_mode=selected.billing_mode
      AND boundary.voltage_level=selected.voltage_level
      AND boundary.valid_from<=stop_from
      AND (boundary.valid_to IS NULL OR stop_from<boundary.valid_to);
  SELECT min(release.valid_from) INTO next_formal_start
    FROM public.tou_plan_v4 plan JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_release_business_month month USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    WHERE plan.price_area_object_id=selected.price_area_object_id
      AND plan.user_category=selected.user_category AND plan.user_type=selected.user_type
      AND plan.billing_mode=selected.billing_mode AND plan.voltage_level=selected.voltage_level
      AND object.scope_type=selected.scope_type
      AND object.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
      AND release.schema_version='4.0.0' AND release.status='PUBLISHED'
      AND month.business_month>effective_month;
  SELECT release.release_id INTO current_release_id
    FROM public.tou_plan_v4 plan
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_release_business_month month USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    WHERE plan.price_area_object_id=selected.price_area_object_id
      AND plan.user_category=selected.user_category AND plan.user_type=selected.user_type
      AND plan.billing_mode=selected.billing_mode AND plan.voltage_level=selected.voltage_level
      AND object.scope_type=selected.scope_type
      AND object.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
      AND release.schema_version='4.0.0' AND release.status='PUBLISHED'
      AND month.business_month<=effective_month
      AND (release.valid_to IS NULL OR release.valid_to>stop_from)
      AND NOT EXISTS (
        SELECT 1 FROM public.tou_v4_boundary boundary
        WHERE boundary.target_price_area_object_id=plan.price_area_object_id
          AND boundary.scope_type=object.scope_type
          AND boundary.owner_oem_id IS NOT DISTINCT FROM object.owner_oem_id
          AND boundary.user_category=plan.user_category
          AND boundary.user_type=plan.user_type
          AND boundary.billing_mode=plan.billing_mode
          AND boundary.voltage_level=plan.voltage_level
          AND boundary.valid_from<=stop_from
          AND (boundary.valid_to IS NULL OR stop_from<boundary.valid_to)
          AND (release.valid_from<boundary.valid_from
            OR release.tou_publish_order IS NULL
            OR release.tou_publish_order<boundary.event_order))
    ORDER BY month.business_month DESC,release.tou_publish_order DESC,release.release_id
    LIMIT 1;
  blocked:=current_release_id IS DISTINCT FROM selected_release_id;
  fingerprint:=md5(jsonb_build_array(to_jsonb(selected),stop_from,
    family_releases,boundaries,current_release_id,next_formal_start)::text);
  RETURN jsonb_build_object('targetReleaseId',selected_release_id,
    'targetPriceAreaObjectId',selected.price_area_object_id,
    'userCategory',selected.user_category,'userType',selected.user_type,
    'billingMode',selected.billing_mode,'voltageLevel',selected.voltage_level,
    'effectiveMonth',effective_month,'nextFormalValidFrom',next_formal_start,
    'blocked',blocked,'fingerprint',fingerprint);
END;
$$;

CREATE OR REPLACE FUNCTION public.catalog_stop_tou_v4_monthly(
  selected_release_id uuid,effective_month text,
  expected_fingerprint text,actor_id uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE selected record; preview jsonb; stop_from timestamptz; new_boundary_id uuid;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT object.scope_type,object.owner_oem_id,plan.* INTO selected
    FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    JOIN public.tou_plan_v4 plan USING(release_id)
    WHERE release.release_id=selected_release_id AND release.status='PUBLISHED'
      AND release.schema_version='4.0.0' AND object.category_code='TOU_PLAN';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_TARGET_NOT_PUBLISHED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(
    'TOU_PLAN_FAMILY',selected.scope_type,selected.owner_oem_id,
    selected.price_area_object_id)::text,0));
  PERFORM object_id FROM public.catalog_object
    WHERE object_id=selected.price_area_object_id AND category_code='PRICE_AREA' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_SELECTION_CHANGED'; END IF;
  PERFORM release_id FROM public.catalog_release
    WHERE release_id=selected_release_id AND status='PUBLISHED' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_SELECTION_CHANGED'; END IF;
  preview:=public.catalog_tou_v4_monthly_stop_preview(selected_release_id,effective_month);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_SELECTION_CHANGED';
  END IF;
  IF (preview->>'blocked')::boolean THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_TARGET_NOT_CURRENT';
  END IF;
  stop_from:=((effective_month||'-01 00:00:00')::timestamp AT TIME ZONE 'UTC');
  INSERT INTO public.tou_v4_boundary(
    target_release_id,target_price_area_object_id,scope_type,owner_oem_id,
    user_category,user_type,billing_mode,voltage_level,valid_from,valid_to,
    boundary_reason,event_order,created_by)
  VALUES (selected_release_id,selected.price_area_object_id,selected.scope_type,
    selected.owner_oem_id,selected.user_category,selected.user_type,
    selected.billing_mode,selected.voltage_level,stop_from,
    (preview->>'nextFormalValidFrom')::timestamptz,'STOPPED',
    nextval('public.catalog_tou_formal_event_order'),actor_id)
  RETURNING boundary_id INTO new_boundary_id;
  PERFORM public.bump_catalog_ui_generation(ARRAY['tou-plans']);
  RETURN jsonb_build_object('status','STOPPED','stopId',new_boundary_id,
    'targetReleaseId',selected_release_id,'effectiveMonth',effective_month);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_ALREADY_EXISTS';
END;
$$;

INSERT INTO public.schema_migration(version) VALUES ('000038_catalog_release_business_month');
COMMIT;
