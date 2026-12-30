BEGIN;

ALTER TABLE public.catalog_release DROP CONSTRAINT catalog_release_schema_version_check;
ALTER TABLE public.catalog_release ADD CONSTRAINT catalog_release_schema_version_check
  CHECK (schema_version IN ('1.0.0', '2.0.0', '3.0.0', '4.0.0'));

-- V3 is the area default. V4 exists only for a complete, exact proxy-tariff
-- classification combination; it never copies the default's periods.
CREATE TABLE public.tou_plan_v4 (
  release_id uuid PRIMARY KEY REFERENCES public.catalog_release(release_id),
  price_area_object_id uuid NOT NULL REFERENCES public.catalog_object(object_id),
  price_area_release_id uuid NOT NULL REFERENCES public.price_area(release_id),
  display_name text NOT NULL CHECK (length(btrim(display_name)) > 0),
  user_category text NOT NULL CHECK (length(btrim(user_category)) > 0),
  user_type text NOT NULL CHECK (length(btrim(user_type)) > 0),
  billing_mode text NOT NULL CHECK (length(btrim(billing_mode)) > 0),
  voltage_level text NOT NULL CHECK (length(btrim(voltage_level)) > 0)
);
CREATE INDEX tou_plan_v4_area_idx ON public.tou_plan_v4(price_area_object_id);
CREATE TABLE public.tou_period_v4 (
  release_id uuid NOT NULL REFERENCES public.tou_plan_v4(release_id),
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  day_type_code text NOT NULL,
  start_minute integer NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute integer NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  tier_code text NOT NULL CHECK (tier_code IN ('SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY')),
  period_order integer NOT NULL CHECK (period_order > 0),
  PRIMARY KEY(release_id, period_order),
  CHECK (start_minute < end_minute)
);
GRANT SELECT,INSERT,UPDATE,DELETE ON public.tou_plan_v4,public.tou_period_v4
  TO yhcpower_app;
GRANT SELECT ON public.tou_plan_v4,public.tou_period_v4 TO yhcpower_runtime;

-- A target-scoped negative boundary is not an old value or a second catalog.
-- It keeps a stopped/deleted exact combination from silently reviving an
-- earlier published V4 while leaving the independently published V3 default.
CREATE TABLE public.tou_v4_boundary (
  boundary_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_release_id uuid NOT NULL,
  target_price_area_object_id uuid NOT NULL,
  scope_type text NOT NULL CHECK (scope_type IN ('GLOBAL','OEM')),
  owner_oem_id uuid,
  user_category text NOT NULL,
  user_type text NOT NULL,
  billing_mode text NOT NULL,
  voltage_level text NOT NULL,
  valid_from timestamptz NOT NULL,
  valid_to timestamptz,
  boundary_reason text NOT NULL CHECK (boundary_reason IN ('STOPPED','DELETED')),
  event_order bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  CONSTRAINT tou_v4_boundary_scope_ck CHECK (
    (scope_type='GLOBAL' AND owner_oem_id IS NULL)
    OR (scope_type='OEM' AND owner_oem_id IS NOT NULL)),
  CONSTRAINT tou_v4_boundary_month_ck CHECK (
    valid_from AT TIME ZONE 'Asia/Shanghai' =
    date_trunc('month',valid_from AT TIME ZONE 'Asia/Shanghai')),
  CONSTRAINT tou_v4_boundary_window_ck CHECK (valid_to IS NULL OR valid_to>valid_from),
  CONSTRAINT tou_v4_boundary_unique UNIQUE(target_release_id,valid_from,boundary_reason)
);
CREATE INDEX tou_v4_boundary_lookup_idx ON public.tou_v4_boundary
  (target_price_area_object_id,valid_from);
ALTER TABLE public.tou_v4_boundary OWNER TO yhcpower_app;
REVOKE ALL ON public.tou_v4_boundary FROM PUBLIC,yhcpower_runtime;
GRANT SELECT ON public.tou_v4_boundary TO yhcpower_runtime,yhcpower_catalog_delete_owner;
GRANT INSERT,DELETE ON public.tou_v4_boundary TO yhcpower_catalog_delete_owner;
GRANT USAGE ON SEQUENCE public.catalog_tou_formal_event_order
  TO yhcpower_catalog_delete_owner;
CREATE TRIGGER catalog_formal_data_revision_tou_v4_boundary
  AFTER INSERT OR UPDATE OR DELETE ON public.tou_v4_boundary
  FOR EACH ROW EXECUTE FUNCTION public.bump_catalog_formal_data_revision();
GRANT SELECT,DELETE ON public.tou_plan_v4,public.tou_period_v4,
  public.catalog_review_publication_release,public.catalog_review_publication_candidate,
  public.proxy_tariff_v5_key_publication TO yhcpower_catalog_delete_owner;

-- The existing transaction-bound ticket is the only physical-delete escape
-- from published TOU immutability. Permit V4 without weakening direct writes.
CREATE OR REPLACE FUNCTION public.catalog_tou_exact_delete_ticketed(target_release_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.catalog_tou_exact_delete_ticket ticket
    JOIN public.catalog_release release ON release.release_id=ticket.release_id
    JOIN public.catalog_object object ON object.object_id=release.object_id
    WHERE ticket.transaction_id=txid_current()
      AND ticket.release_id=target_release_id
      AND ticket.object_id=release.object_id
      AND release.status='INACTIVE' AND release.schema_version IN ('3.0.0','4.0.0')
      AND object.category_code='TOU_PLAN'
  );
$$;

-- Review membership can be removed only as part of the same exact ticketed
-- deletion; ordinary append-only publication records remain protected.
CREATE OR REPLACE FUNCTION public.catalog_review_publication_append_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' AND TG_TABLE_NAME IN
    ('catalog_review_publication_release','catalog_review_publication_candidate') THEN
    IF public.catalog_tou_exact_delete_ticketed(OLD.release_id)
       OR public.catalog_proxy_v22_delete_ticketed(OLD.release_id) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING MESSAGE='CATALOG_REVIEW_PUBLICATION_APPEND_ONLY';
END;
$$;

CREATE OR REPLACE FUNCTION public.catalog_tou_assign_publish_order()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE release_scope text; release_owner uuid; source_area uuid;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED'
    OR NEW.schema_version NOT IN ('3.0.0','4.0.0') OR NOT EXISTS (
      SELECT 1 FROM public.catalog_object
      WHERE object_id=NEW.object_id AND category_code='TOU_PLAN'
    ) THEN RETURN NEW; END IF;
  SELECT scope_type,owner_oem_id INTO release_scope,release_owner
    FROM public.catalog_object WHERE object_id=NEW.object_id;
  IF NEW.schema_version='4.0.0' THEN
    SELECT price_area_object_id INTO source_area FROM public.tou_plan_v4
      WHERE release_id=NEW.release_id;
  ELSE
    SELECT price_area_object_id INTO source_area FROM public.tou_plan_v3
      WHERE release_id=NEW.release_id;
  END IF;
  IF source_area IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array('TOU_PLAN_FAMILY',release_scope,release_owner,source_area)::text,0));
  NEW.tou_publish_order := nextval('public.catalog_tou_formal_event_order');
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.catalog_tou_v4_publish_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  plan public.tou_plan_v4%ROWTYPE;
  release_scope text;
  release_owner uuid;
  effective_month timestamp;
  business_key text;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED'
     OR NEW.schema_version <> '4.0.0' THEN RETURN NEW; END IF;
  IF (SELECT category_code FROM public.catalog_object WHERE object_id=NEW.object_id) <> 'TOU_PLAN' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO plan FROM public.tou_plan_v4 WHERE release_id=NEW.release_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='TOU_PAYLOAD_REQUIRED'; END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_PUBLICATION_REQUIRES_READ_COMMITTED';
  END IF;
  IF NEW.valid_from AT TIME ZONE 'Asia/Shanghai' <>
       date_trunc('month', NEW.valid_from AT TIME ZONE 'Asia/Shanghai')
     OR (NEW.valid_to IS NOT NULL AND NEW.valid_to AT TIME ZONE 'Asia/Shanghai' <>
       date_trunc('month', NEW.valid_to AT TIME ZONE 'Asia/Shanghai')) THEN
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
  effective_month := date_trunc('month',NEW.valid_from AT TIME ZONE 'Asia/Shanghai');
  business_key := jsonb_build_array('TOU_PLAN_V4',release_scope,release_owner,
    plan.price_area_object_id,effective_month,plan.user_category,plan.user_type,
    plan.billing_mode,plan.voltage_level)::text;
  PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
  IF EXISTS (
    SELECT 1 FROM public.tou_plan_v4 prior_plan
    JOIN public.catalog_release prior ON prior.release_id=prior_plan.release_id
    JOIN public.catalog_object prior_object ON prior_object.object_id=prior.object_id
    WHERE prior.release_id<>NEW.release_id AND prior.status='PUBLISHED'
      AND prior.schema_version='4.0.0' AND prior_object.category_code='TOU_PLAN'
      AND prior_object.scope_type=release_scope
      AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
      AND prior_plan.price_area_object_id=plan.price_area_object_id
      AND date_trunc('month',prior.valid_from AT TIME ZONE 'Asia/Shanghai')=effective_month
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
CREATE TRIGGER catalog_tou_v4_publish_guard_trigger
  AFTER UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_tou_v4_publish_guard();

-- Published payload is immutable. Any later exception needs its own draft and
-- formally reviewed release; a former release is never a selectable fallback.
CREATE TRIGGER catalog_tou_plan_v4_payload_guard_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON public.tou_plan_v4
  FOR EACH ROW EXECUTE FUNCTION public.catalog_tou_v3_payload_guard();
CREATE TRIGGER catalog_tou_period_v4_payload_guard_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON public.tou_period_v4
  FOR EACH ROW EXECUTE FUNCTION public.catalog_tou_v3_payload_guard();

CREATE FUNCTION public.catalog_tou_v4_monthly_stop_preview(
  selected_release_id uuid, effective_month text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE selected record; stop_from timestamptz; month_end timestamptz;
  current_release_id uuid; next_formal_start timestamptz;
  family_releases jsonb; boundaries jsonb;
  blocked boolean; fingerprint text;
BEGIN
  IF effective_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_INVALID_MONTH';
  END IF;
  stop_from := (effective_month || '-01 00:00:00')::timestamp AT TIME ZONE 'Asia/Shanghai';
  month_end := ((effective_month || '-01')::date + interval '1 month')::timestamp
    AT TIME ZONE 'Asia/Shanghai';
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
         plan.price_area_object_id,plan.user_category,plan.user_type,
         plan.billing_mode,plan.voltage_level INTO selected
    FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    JOIN public.tou_plan_v4 plan USING(release_id)
    WHERE release.release_id=selected_release_id AND release.status='PUBLISHED'
      AND release.schema_version='4.0.0' AND object.category_code='TOU_PLAN';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',release.release_id,
      'validFrom',release.valid_from,'validTo',release.valid_to,
      'publishOrder',release.tou_publish_order,'status',release.status)
      ORDER BY release.valid_from,release.release_id),'[]'::jsonb)
    INTO family_releases FROM public.tou_plan_v4 plan
    JOIN public.catalog_release release USING(release_id)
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
    JOIN public.catalog_object object USING(object_id)
    WHERE plan.price_area_object_id=selected.price_area_object_id
      AND plan.user_category=selected.user_category AND plan.user_type=selected.user_type
      AND plan.billing_mode=selected.billing_mode AND plan.voltage_level=selected.voltage_level
      AND object.scope_type=selected.scope_type
      AND object.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
      AND release.schema_version='4.0.0' AND release.status='PUBLISHED'
      AND release.valid_from>stop_from;
  SELECT release.release_id INTO current_release_id
    FROM public.tou_plan_v4 plan
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    WHERE plan.price_area_object_id=selected.price_area_object_id
      AND plan.user_category=selected.user_category AND plan.user_type=selected.user_type
      AND plan.billing_mode=selected.billing_mode AND plan.voltage_level=selected.voltage_level
      AND object.scope_type=selected.scope_type
      AND object.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
      AND release.schema_version='4.0.0' AND release.status='PUBLISHED'
      AND release.valid_from<=stop_from
      AND (release.valid_to IS NULL OR release.valid_to>=month_end)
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
    ORDER BY release.valid_from DESC,release.tou_publish_order DESC,release.release_id
    LIMIT 1;
  blocked := current_release_id IS DISTINCT FROM selected_release_id;
  fingerprint := md5(jsonb_build_array(to_jsonb(selected),stop_from,
    family_releases,boundaries,current_release_id,next_formal_start)::text);
  RETURN jsonb_build_object('targetReleaseId',selected_release_id,
    'targetPriceAreaObjectId',selected.price_area_object_id,
    'userCategory',selected.user_category,'userType',selected.user_type,
    'billingMode',selected.billing_mode,'voltageLevel',selected.voltage_level,
    'effectiveMonth',effective_month,'nextFormalValidFrom',next_formal_start,
    'blocked',blocked,'fingerprint',fingerprint);
END;
$$;
ALTER FUNCTION public.catalog_tou_v4_monthly_stop_preview(uuid,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_v4_monthly_stop_preview(uuid,text) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_tou_v4_monthly_stop_preview(uuid,text)
  TO yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_stop_tou_v4_monthly(
  selected_release_id uuid, effective_month text,
  expected_fingerprint text, actor_id uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE selected record; preview jsonb; stop_from timestamptz; new_boundary_id uuid;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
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
  preview := public.catalog_tou_v4_monthly_stop_preview(selected_release_id,effective_month);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_SELECTION_CHANGED';
  END IF;
  IF (preview->>'blocked')::boolean THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_TARGET_NOT_CURRENT';
  END IF;
  stop_from := (effective_month || '-01 00:00:00')::timestamp AT TIME ZONE 'Asia/Shanghai';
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
ALTER FUNCTION public.catalog_stop_tou_v4_monthly(uuid,text,text,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_stop_tou_v4_monthly(uuid,text,text,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_stop_tou_v4_monthly(uuid,text,text,uuid)
  TO yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_tou_v4_current_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; dependency_ids uuid[]; dependencies jsonb;
  periods jsonb; sources jsonb; review_releases jsonb;
  review_candidates jsonb; v5_memberships jsonb;
  family_releases jsonb; boundaries jsonb;
  next_formal_start timestamptz; aligned boolean; valid_to_aligned boolean;
  snapshot jsonb;
BEGIN
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
         plan.price_area_object_id,plan.user_category,plan.user_type,
         plan.billing_mode,plan.voltage_level INTO target
    FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    JOIN public.tou_plan_v4 plan USING(release_id)
    WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
      AND release.schema_version='4.0.0' AND object.category_code='TOU_PLAN';
  IF NOT FOUND THEN RETURN NULL; END IF;
  WITH RECURSIVE dependent(release_id) AS (
    SELECT release_id FROM public.proxy_tariff_v3
      WHERE tou_plan_release_id=target_release_id
    UNION
    SELECT release_id FROM public.proxy_tariff_v22_detail
      WHERE base_release_id=target_release_id
    UNION
    SELECT detail.release_id FROM public.proxy_tariff_v22_detail detail
      JOIN dependent prior ON detail.base_release_id=prior.release_id
  ) SELECT coalesce(array_agg(release_id ORDER BY release_id),ARRAY[]::uuid[])
      INTO dependency_ids FROM dependent;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'releaseId',release.release_id,'objectId',release.object_id,
      'status',release.status,'schemaVersion',release.schema_version,
      'priceAreaObjectId',price.price_area_object_id,
      'billingPeriod',price.billing_period,'userCategory',price.user_category,
      'userType',price.user_type,'billingMode',price.billing_mode,
      'voltageLevel',price.voltage_level,'touPlanReleaseId',price.tou_plan_release_id)
      ORDER BY release.release_id),'[]'::jsonb)
    INTO dependencies FROM public.catalog_release release
    JOIN public.proxy_tariff_v3 price USING(release_id)
    WHERE release.release_id=ANY(dependency_ids);
  SELECT coalesce(jsonb_agg(to_jsonb(period) ORDER BY period.period_order),'[]'::jsonb)
    INTO periods FROM public.tou_period_v4 period WHERE period.release_id=target_release_id;
  SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.release_id,source.source_id),'[]'::jsonb)
    INTO sources FROM public.catalog_release_source source
    WHERE source.release_id=target_release_id OR source.release_id=ANY(dependency_ids);
  SELECT coalesce(jsonb_agg(to_jsonb(member) ORDER BY member.release_id),'[]'::jsonb)
    INTO review_releases FROM public.catalog_review_publication_release member
    WHERE member.release_id=target_release_id OR member.release_id=ANY(dependency_ids);
  SELECT coalesce(jsonb_agg(to_jsonb(member) ORDER BY member.release_id),'[]'::jsonb)
    INTO review_candidates FROM public.catalog_review_publication_candidate member
    WHERE member.release_id=target_release_id OR member.release_id=ANY(dependency_ids);
  SELECT coalesce(jsonb_agg(to_jsonb(member) ORDER BY member.release_id),'[]'::jsonb)
    INTO v5_memberships FROM public.proxy_tariff_v5_key_publication member
    WHERE member.release_id=target_release_id OR member.release_id=ANY(dependency_ids);
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',release.release_id,
      'objectId',release.object_id,'validFrom',release.valid_from,
      'validTo',release.valid_to,'publishOrder',release.tou_publish_order,
      'status',release.status) ORDER BY release.valid_from,release.release_id),'[]'::jsonb)
    INTO family_releases FROM public.tou_plan_v4 plan
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    WHERE plan.price_area_object_id=target.price_area_object_id
      AND plan.user_category=target.user_category AND plan.user_type=target.user_type
      AND plan.billing_mode=target.billing_mode AND plan.voltage_level=target.voltage_level
      AND object.scope_type=target.scope_type
      AND object.owner_oem_id IS NOT DISTINCT FROM target.owner_oem_id
      AND release.schema_version='4.0.0' AND release.status IN ('PUBLISHED','INACTIVE');
  SELECT coalesce(jsonb_agg(to_jsonb(boundary) ORDER BY boundary.valid_from,boundary.event_order),'[]'::jsonb)
    INTO boundaries FROM public.tou_v4_boundary boundary
    WHERE boundary.target_price_area_object_id=target.price_area_object_id
      AND boundary.scope_type=target.scope_type
      AND boundary.owner_oem_id IS NOT DISTINCT FROM target.owner_oem_id
      AND boundary.user_category=target.user_category
      AND boundary.user_type=target.user_type
      AND boundary.billing_mode=target.billing_mode
      AND boundary.voltage_level=target.voltage_level;
  SELECT min(release.valid_from) INTO next_formal_start
    FROM public.tou_plan_v4 plan JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    WHERE plan.price_area_object_id=target.price_area_object_id
      AND plan.user_category=target.user_category AND plan.user_type=target.user_type
      AND plan.billing_mode=target.billing_mode AND plan.voltage_level=target.voltage_level
      AND object.scope_type=target.scope_type
      AND object.owner_oem_id IS NOT DISTINCT FROM target.owner_oem_id
      AND release.schema_version='4.0.0' AND release.status='PUBLISHED'
      AND release.valid_from>target.valid_from;
  aligned := target.valid_from AT TIME ZONE 'Asia/Shanghai'
    = date_trunc('month',target.valid_from AT TIME ZONE 'Asia/Shanghai');
  valid_to_aligned := target.valid_to IS NULL OR target.valid_to AT TIME ZONE 'Asia/Shanghai'
    = date_trunc('month',target.valid_to AT TIME ZONE 'Asia/Shanghai');
  snapshot := jsonb_build_array(to_jsonb(target),periods,sources,dependencies,
    review_releases,review_candidates,v5_memberships,family_releases,boundaries,
    next_formal_start,aligned,valid_to_aligned);
  RETURN jsonb_build_object('targetReleaseId',target_release_id,
    'targetObjectId',target.object_id,
    'targetPriceAreaObjectId',target.price_area_object_id,
    'userCategory',target.user_category,'userType',target.user_type,
    'billingMode',target.billing_mode,'voltageLevel',target.voltage_level,
    'validFrom',target.valid_from,'nextFormalValidFrom',next_formal_start,
    'dependencies',dependencies,'reviewReleases',review_releases,
    'reviewCandidates',review_candidates,'v5Memberships',v5_memberships,
    'blockedReasons',CASE WHEN EXISTS (
      SELECT 1 FROM public.proxy_tariff_v3 price
      WHERE price.release_id=ANY(dependency_ids)
        AND price.price_area_object_id<>target.price_area_object_id)
      THEN jsonb_build_array('CROSS_PRICE_AREA_DEPENDENCY') ELSE '[]'::jsonb END,
    'blocked',NOT aligned OR NOT valid_to_aligned OR EXISTS (
      SELECT 1 FROM public.proxy_tariff_v3 price
      WHERE price.release_id=ANY(dependency_ids)
        AND price.price_area_object_id<>target.price_area_object_id),
    'fingerprint',md5(snapshot::text));
END;
$$;
ALTER FUNCTION public.catalog_tou_v4_current_delete_preview(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_v4_current_delete_preview(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_tou_v4_current_delete_preview(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

CREATE TABLE public.catalog_tou_v4_delete_audit (
  deletion_id uuid PRIMARY KEY,
  target_release_id uuid NOT NULL,
  target_object_id uuid NOT NULL,
  dependent_release_ids uuid[] NOT NULL,
  selection_fingerprint text NOT NULL,
  deleted_by uuid NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
ALTER TABLE public.catalog_tou_v4_delete_audit OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON public.catalog_tou_v4_delete_audit FROM PUBLIC,yhcpower_runtime;
CREATE TRIGGER catalog_tou_v4_delete_audit_immutable_trigger
  BEFORE UPDATE OR DELETE ON public.catalog_tou_v4_delete_audit
  FOR EACH ROW EXECUTE FUNCTION public.catalog_object_immutable();

CREATE FUNCTION public.catalog_delete_tou_v4_current_exact(
  target_release_id uuid, expected_fingerprint text, actor_id uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; preview jsonb; dependency_ids uuid[]; all_release_ids uuid[];
  all_object_ids uuid[]; gap_end timestamptz; deletion_id uuid;
  changed_count integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT release.object_id,release.valid_from,release.valid_to,
      object.scope_type,object.owner_oem_id,plan.price_area_object_id,
      plan.user_category,plan.user_type,plan.billing_mode,plan.voltage_level
    INTO target FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    JOIN public.tou_plan_v4 plan USING(release_id)
    WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
      AND release.schema_version='4.0.0' AND object.category_code='TOU_PLAN';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(
    'TOU_PLAN_FAMILY',target.scope_type,target.owner_oem_id,
    target.price_area_object_id)::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(
    'TOU_PLAN_V4',target.scope_type,target.owner_oem_id,
    target.price_area_object_id,
    date_trunc('month',target.valid_from AT TIME ZONE 'Asia/Shanghai'),
    target.user_category,target.user_type,target.billing_mode,target.voltage_level)::text,0));
  PERFORM object_id FROM public.catalog_object
    WHERE object_id=target.price_area_object_id AND category_code='PRICE_AREA' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  PERFORM object_id FROM public.catalog_object WHERE object_id=target.object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=target_release_id FOR UPDATE;
  preview := public.catalog_tou_v4_current_delete_preview(target_release_id);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  IF (preview->>'blocked')::boolean THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_DEPENDENCIES_OUTSIDE_EXACT_SCOPE';
  END IF;
  SELECT coalesce(array_agg((item.value->>'releaseId')::uuid ORDER BY
      (item.value->>'releaseId')::uuid),ARRAY[]::uuid[])
    INTO dependency_ids FROM jsonb_array_elements(preview->'dependencies') item(value);
  all_release_ids := array_append(dependency_ids,target_release_id);
  SELECT coalesce(array_agg(DISTINCT release.object_id ORDER BY release.object_id),ARRAY[]::uuid[])
    INTO all_object_ids FROM public.catalog_release release
    WHERE release.release_id=ANY(all_release_ids);
  PERFORM object_id FROM public.catalog_object WHERE object_id=ANY(all_object_ids)
    ORDER BY object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=ANY(all_release_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id FROM public.proxy_tariff_v3 WHERE release_id=ANY(dependency_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id FROM public.proxy_tariff_v22_detail WHERE release_id=ANY(dependency_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id,tier_code FROM public.proxy_tariff_rate_v3
    WHERE release_id=ANY(dependency_ids) ORDER BY release_id,tier_code FOR UPDATE;
  PERFORM release_id,component_code FROM public.proxy_tariff_component_v3
    WHERE release_id=ANY(dependency_ids) ORDER BY release_id,component_code FOR UPDATE;
  PERFORM release_id,source_id FROM public.catalog_release_source
    WHERE release_id=ANY(all_release_ids) ORDER BY release_id,source_id FOR UPDATE;
  -- Parent release FOR UPDATE blocks new FK memberships. These append-only
  -- children cannot be modified in place, so no broader UPDATE grant is needed.
  IF public.catalog_tou_v4_current_delete_preview(target_release_id)->>'fingerprint'
     IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  INSERT INTO public.catalog_tou_exact_delete_ticket(transaction_id,release_id,object_id)
    VALUES (txid_current(),target_release_id,target.object_id);
  INSERT INTO public.catalog_proxy_v22_delete_ticket(transaction_id,release_id,object_id)
    SELECT txid_current(),release_id,object_id FROM public.catalog_release
    WHERE release_id=ANY(dependency_ids);
  UPDATE public.catalog_release SET status='INACTIVE'
    WHERE release_id=ANY(all_release_ids) AND status='PUBLISHED';
  DELETE FROM public.catalog_review_publication_release
    WHERE release_id=ANY(all_release_ids);
  DELETE FROM public.catalog_review_publication_candidate
    WHERE release_id=ANY(all_release_ids);
  DELETE FROM public.proxy_tariff_v5_key_publication
    WHERE release_id=ANY(all_release_ids);
  DELETE FROM public.proxy_tariff_rate_v3 WHERE release_id=ANY(dependency_ids);
  DELETE FROM public.proxy_tariff_component_v3 WHERE release_id=ANY(dependency_ids);
  DELETE FROM public.proxy_tariff_v22_detail WHERE release_id=ANY(dependency_ids);
  DELETE FROM public.proxy_tariff_v3 WHERE release_id=ANY(dependency_ids);
  DELETE FROM public.tou_period_v4 WHERE release_id=target_release_id;
  DELETE FROM public.tou_plan_v4 WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release_source WHERE release_id=ANY(all_release_ids);
  DELETE FROM public.catalog_release WHERE release_id=ANY(all_release_ids);
  GET DIAGNOSTICS changed_count=ROW_COUNT;
  IF changed_count<>cardinality(all_release_ids) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  DELETE FROM public.catalog_object object WHERE object.object_id=ANY(all_object_ids)
    AND NOT EXISTS (SELECT 1 FROM public.catalog_release release
      WHERE release.object_id=object.object_id);
  DELETE FROM public.catalog_proxy_v22_delete_ticket
    WHERE transaction_id=txid_current() AND release_id=ANY(dependency_ids);
  DELETE FROM public.catalog_tou_exact_delete_ticket
    WHERE transaction_id=txid_current() AND release_id=target_release_id;
  gap_end := CASE WHEN target.valid_to IS NULL THEN
      (preview->>'nextFormalValidFrom')::timestamptz
    WHEN preview->>'nextFormalValidFrom' IS NULL THEN target.valid_to
    ELSE least(target.valid_to,(preview->>'nextFormalValidFrom')::timestamptz) END;
  -- A permanent delete supersedes only this release's monthly stops; otherwise
  -- those STOPPED boundaries would still hide the V3 area default.
  DELETE FROM public.tou_v4_boundary AS boundary
    WHERE boundary.target_release_id=catalog_delete_tou_v4_current_exact.target_release_id
      AND boundary.boundary_reason='STOPPED';
  INSERT INTO public.tou_v4_boundary(
    target_release_id,target_price_area_object_id,scope_type,owner_oem_id,
    user_category,user_type,billing_mode,voltage_level,valid_from,valid_to,
    boundary_reason,event_order,created_by)
  VALUES (target_release_id,target.price_area_object_id,target.scope_type,
    target.owner_oem_id,target.user_category,target.user_type,target.billing_mode,
    target.voltage_level,target.valid_from,gap_end,'DELETED',
    nextval('public.catalog_tou_formal_event_order'),actor_id);
  deletion_id := gen_random_uuid();
  INSERT INTO public.catalog_tou_v4_delete_audit(
    deletion_id,target_release_id,target_object_id,dependent_release_ids,
    selection_fingerprint,deleted_by)
  VALUES (deletion_id,target_release_id,target.object_id,dependency_ids,
    expected_fingerprint,actor_id);
  PERFORM public.bump_catalog_ui_generation(ARRAY['tou-plans','proxy-tariffs']);
  RETURN jsonb_build_object('status','DELETED','deletionId',deletion_id,
    'targetReleaseId',target_release_id,'targetObjectId',target.object_id,
    'dependentReleaseIds',to_jsonb(dependency_ids));
END;
$$;
ALTER FUNCTION public.catalog_delete_tou_v4_current_exact(uuid,text,uuid)
  OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_delete_tou_v4_current_exact(uuid,text,uuid)
  FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_delete_tou_v4_current_exact(uuid,text,uuid)
  TO yhcpower_app;

INSERT INTO public.schema_migration(version) VALUES ('000031_tou_dimensional_applicability');
COMMIT;
