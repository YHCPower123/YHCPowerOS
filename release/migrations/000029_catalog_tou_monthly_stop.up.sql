BEGIN;

-- One database-side ordering point for TOU publications and stops. Legacy
-- published releases have NULL order and therefore predate every new stop.
CREATE SEQUENCE public.catalog_tou_formal_event_order;
ALTER SEQUENCE public.catalog_tou_formal_event_order OWNER TO yhcpower_app;
ALTER TABLE public.catalog_release ADD COLUMN tou_publish_order bigint;

CREATE FUNCTION public.catalog_tou_assign_publish_order()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE release_scope text; release_owner uuid; source_area uuid;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED'
    OR NEW.schema_version <> '3.0.0' OR NOT EXISTS (
      SELECT 1 FROM public.catalog_object
      WHERE object_id=NEW.object_id AND category_code='TOU_PLAN'
    ) THEN RETURN NEW; END IF;
  SELECT scope_type,owner_oem_id INTO release_scope,release_owner
    FROM public.catalog_object WHERE object_id=NEW.object_id;
  SELECT price_area_object_id INTO source_area
    FROM public.tou_plan_v3 WHERE release_id=NEW.release_id;
  IF source_area IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array('TOU_PLAN_FAMILY',release_scope,release_owner,source_area)::text,0));
  NEW.tou_publish_order := nextval('public.catalog_tou_formal_event_order');
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_tou_assign_publish_order() OWNER TO yhcpower_app;
CREATE TRIGGER catalog_tou_assign_publish_order_trigger
  BEFORE UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_tou_assign_publish_order();

-- A monthly stop is a negative formal boundary, not an inactive copy or a
-- replacement candidate.  Deleting its exact target release removes this
-- marker in the same transaction; the exact-delete absence then owns the gap.
CREATE TABLE public.catalog_tou_monthly_stop (
  stop_id uuid PRIMARY KEY,
  target_release_id uuid NOT NULL REFERENCES public.catalog_release(release_id) ON DELETE CASCADE,
  source_price_area_object_id uuid NOT NULL,
  scope_type text NOT NULL CHECK (scope_type IN ('GLOBAL','OEM')),
  owner_oem_id uuid NULL,
  valid_from timestamptz NOT NULL,
  stopped_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  stop_order bigint NOT NULL,
  stopped_by uuid NOT NULL,
  CONSTRAINT catalog_tou_monthly_stop_scope_ck CHECK (
    (scope_type='GLOBAL' AND owner_oem_id IS NULL)
    OR (scope_type='OEM' AND owner_oem_id IS NOT NULL)
  ),
  CONSTRAINT catalog_tou_monthly_stop_month_ck CHECK (
    valid_from AT TIME ZONE 'Asia/Shanghai'
      = date_trunc('month',valid_from AT TIME ZONE 'Asia/Shanghai')
  ),
  CONSTRAINT catalog_tou_monthly_stop_unique
    UNIQUE (target_release_id,valid_from)
);
ALTER TABLE public.catalog_tou_monthly_stop OWNER TO yhcpower_app;
REVOKE ALL ON public.catalog_tou_monthly_stop FROM PUBLIC,yhcpower_runtime;
GRANT SELECT ON public.catalog_tou_monthly_stop TO yhcpower_runtime;
CREATE INDEX catalog_tou_monthly_stop_lookup_idx
  ON public.catalog_tou_monthly_stop(source_price_area_object_id,valid_from);

CREATE FUNCTION public.catalog_tou_monthly_stop_preview(
  selected_release_id uuid, effective_month text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE selected record; stop_from timestamptz; month_end timestamptz;
  mapped_targets jsonb; family_releases jsonb; active_stops jsonb;
  not_current boolean; fingerprint text;
BEGIN
  IF effective_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_INVALID_MONTH';
  END IF;
  stop_from := (effective_month || '-01 00:00:00')::timestamp AT TIME ZONE 'Asia/Shanghai';
  month_end := ((effective_month || '-01')::date + interval '1 month')::timestamp
    AT TIME ZONE 'Asia/Shanghai';
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
         plan.price_area_object_id INTO selected
    FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    JOIN public.tou_plan_v3 plan USING(release_id)
    WHERE release.release_id=selected_release_id;
  IF NOT FOUND OR selected.category_code<>'TOU_PLAN'
    OR selected.schema_version<>'3.0.0' OR selected.status<>'PUBLISHED' THEN
    RETURN NULL;
  END IF;
  SELECT coalesce(jsonb_agg(mapping.target_price_area_object_id
      ORDER BY mapping.target_price_area_object_id),'[]'::jsonb)
    INTO mapped_targets FROM public.tou_price_area_source mapping
    WHERE mapping.source_price_area_object_id=selected.price_area_object_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',release.release_id,
      'validFrom',release.valid_from,'validTo',release.valid_to,
      'publishedAt',release.published_at,'publishOrder',release.tou_publish_order,
      'status',release.status)
      ORDER BY release.valid_from,release.release_id),'[]'::jsonb)
    INTO family_releases FROM public.tou_plan_v3 plan
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    WHERE plan.price_area_object_id=selected.price_area_object_id
      AND object.category_code='TOU_PLAN' AND object.scope_type=selected.scope_type
      AND object.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
      AND release.schema_version='3.0.0' AND release.status IN ('PUBLISHED','INACTIVE');
  SELECT coalesce(jsonb_agg(jsonb_build_object('stopId',stop_id,
      'validFrom',valid_from,'stoppedAt',stopped_at,'stopOrder',stop_order)
      ORDER BY valid_from,stop_id),'[]'::jsonb)
    INTO active_stops FROM public.catalog_tou_monthly_stop
    WHERE source_price_area_object_id=selected.price_area_object_id
      AND scope_type=selected.scope_type
      AND owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
      AND valid_from<=stop_from;
  not_current := selected.valid_from>stop_from
    OR (selected.valid_to IS NOT NULL AND selected.valid_to<month_end)
    OR EXISTS (
      SELECT 1 FROM public.tou_plan_v3 plan
      JOIN public.catalog_release release USING(release_id)
      JOIN public.catalog_object object USING(object_id)
      WHERE plan.price_area_object_id=selected.price_area_object_id
        AND object.category_code='TOU_PLAN' AND object.scope_type=selected.scope_type
        AND object.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
        AND release.schema_version='3.0.0' AND release.status='PUBLISHED'
        AND release.release_id<>selected_release_id
        AND release.valid_from>selected.valid_from AND release.valid_from<=stop_from
    ) OR EXISTS (
      SELECT 1 FROM public.catalog_current_absence gap
      WHERE gap.category_code='TOU_PLAN'
        AND gap.business_key->>'sourcePriceAreaObjectId'=selected.price_area_object_id::text
        AND gap.scope_type=selected.scope_type
        AND gap.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
        AND gap.valid_from<=stop_from AND (gap.valid_to IS NULL OR stop_from<gap.valid_to)
        AND selected.valid_from<gap.valid_from
    ) OR EXISTS (
      SELECT 1 FROM public.catalog_tou_monthly_stop stop
      WHERE stop.source_price_area_object_id=selected.price_area_object_id
        AND stop.scope_type=selected.scope_type
        AND stop.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
        AND stop.valid_from<=stop_from
        AND (selected.valid_from<stop.valid_from
          OR selected.tou_publish_order IS NULL
          OR selected.tou_publish_order<stop.stop_order)
    );
  fingerprint:=md5(jsonb_build_array(to_jsonb(selected),stop_from,
    mapped_targets,family_releases,active_stops,not_current)::text);
  RETURN jsonb_build_object('targetReleaseId',selected_release_id,
    'sourcePriceAreaObjectId',selected.price_area_object_id,
    'affectedTargetPriceAreaObjectIds',mapped_targets,
    'effectiveMonth',effective_month,'targetValidFrom',selected.valid_from,
    'targetValidTo',selected.valid_to,'blocked',not_current,
    'fingerprint',fingerprint);
END;
$$;
ALTER FUNCTION public.catalog_tou_monthly_stop_preview(uuid,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_monthly_stop_preview(uuid,text)
  FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_tou_monthly_stop_preview(uuid,text)
  TO yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_stop_tou_monthly(
  selected_release_id uuid, effective_month text,
  expected_fingerprint text, actor_id uuid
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
  PERFORM pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array('TOU_PLAN_FAMILY',selected.scope_type,
      selected.owner_oem_id,selected.price_area_object_id)::text,0));
  -- Freeze mapping changes and the exact target before rechecking the preview.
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
  stop_from := (effective_month || '-01 00:00:00')::timestamp AT TIME ZONE 'Asia/Shanghai';
  new_stop_id := gen_random_uuid();
  INSERT INTO public.catalog_tou_monthly_stop(
    stop_id,target_release_id,source_price_area_object_id,scope_type,
    owner_oem_id,valid_from,stopped_by,stop_order
  ) VALUES (new_stop_id,selected_release_id,selected.price_area_object_id,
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
ALTER FUNCTION public.catalog_stop_tou_monthly(uuid,text,text,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_stop_tou_monthly(uuid,text,text,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_stop_tou_monthly(uuid,text,text,uuid)
  TO yhcpower_catalog_delete_owner;

-- The existing exact-delete transaction rechecks this public preview under
-- its family lock.  Include stops in the visible impact and fingerprint so a
-- stop inserted after preview invalidates confirmation rather than silently
-- cascading away with the release.
ALTER FUNCTION public.catalog_tou_current_delete_preview(uuid)
  RENAME TO catalog_tou_current_delete_preview_before_stop;
CREATE FUNCTION public.catalog_tou_current_delete_preview(selected_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE original jsonb; stops jsonb; amended jsonb;
BEGIN
  original:=public.catalog_tou_current_delete_preview_before_stop(selected_release_id);
  IF original IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'stopId',stop_id,'validFrom',valid_from,'stoppedAt',stopped_at)
      ORDER BY valid_from,stop_id),'[]'::jsonb)
    INTO stops FROM public.catalog_tou_monthly_stop
    WHERE target_release_id=selected_release_id;
  amended:=jsonb_set(original,'{monthlyStops}',stops);
  RETURN jsonb_set(amended,'{fingerprint}',
    to_jsonb(md5(jsonb_build_array(original->>'fingerprint',stops)::text)));
END;
$$;
ALTER FUNCTION public.catalog_tou_current_delete_preview(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_current_delete_preview(uuid)
  FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_tou_current_delete_preview(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

-- A post-stop formal version may restore the same effective month.  Only the
-- stopped prior release is excluded from the monthly identity conflict; an
-- unstopped competing formal value still blocks publication.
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

  ELSIF category='TOU_PLAN' AND NEW.schema_version='3.0.0' THEN
    SELECT price_area_object_id INTO source_area FROM public.tou_plan_v3 WHERE release_id=NEW.release_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    effective_month := date_trunc('month',NEW.valid_from AT TIME ZONE 'Asia/Shanghai');
    business_key := jsonb_build_array(category,release_scope,release_owner,source_area,effective_month)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM public.tou_plan_v3 prior_tou
      JOIN public.catalog_release prior ON prior.release_id=prior_tou.release_id
      JOIN public.catalog_object prior_object ON prior_object.object_id=prior.object_id
      WHERE prior.release_id<>NEW.release_id AND prior.status='PUBLISHED'
        AND prior.schema_version='3.0.0'
        AND prior_object.category_code=category AND prior_object.scope_type=release_scope
        AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
        AND prior_tou.price_area_object_id=source_area
        AND date_trunc('month',prior.valid_from AT TIME ZONE 'Asia/Shanghai')=effective_month
        AND NOT EXISTS (
          SELECT 1 FROM public.catalog_tou_monthly_stop stop
          WHERE stop.target_release_id=prior.release_id
            AND stop.valid_from<=NEW.valid_from
            AND NEW.tou_publish_order>stop.stop_order
        )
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

  ELSIF category='TOU_PLAN' AND NEW.schema_version='3.0.0' THEN
    SELECT * INTO tou FROM tou_plan_v3 WHERE release_id=NEW.release_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    SELECT EXISTS(SELECT 1 FROM catalog_release_source
                  WHERE release_id=NEW.release_id AND source_type_code='APPROVED_BASE_TABLE') INTO tou_is_base;
    business_key := jsonb_build_array(category,release_scope,release_owner,
      tou.price_area_object_id,NEW.valid_from)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM catalog_release prior
      JOIN catalog_object prior_object ON prior_object.object_id=prior.object_id
      JOIN tou_plan_v3 prior_tou ON prior_tou.release_id=prior.release_id
      WHERE prior.release_id<>NEW.release_id AND prior.status='PUBLISHED'
        AND prior.schema_version='3.0.0' AND prior.valid_from=NEW.valid_from
        AND prior_object.category_code=category AND prior_object.scope_type=release_scope
        AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
        AND prior_tou.price_area_object_id=tou.price_area_object_id
        AND (tou_is_base
          OR EXISTS(SELECT 1 FROM catalog_release_source prior_source
                    WHERE prior_source.release_id=prior.release_id AND prior_source.source_type_code='APPROVED_BASE_TABLE')
          OR (
            ARRAY(SELECT unnest(prior_tou.applicable_cities) ORDER BY 1)=ARRAY(SELECT unnest(tou.applicable_cities) ORDER BY 1)
            AND ARRAY(SELECT unnest(prior_tou.applicable_user_categories) ORDER BY 1)=ARRAY(SELECT unnest(tou.applicable_user_categories) ORDER BY 1)
            AND ARRAY(SELECT unnest(prior_tou.applicable_user_types) ORDER BY 1)=ARRAY(SELECT unnest(tou.applicable_user_types) ORDER BY 1)
          ))
        AND NOT EXISTS (
          SELECT 1 FROM public.catalog_tou_monthly_stop stop
          WHERE stop.target_release_id=prior.release_id
            AND stop.valid_from<=NEW.valid_from
            AND NEW.tou_publish_order>stop.stop_order
        )
    ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;

  ELSIF category='PROXY_TARIFF' AND NEW.schema_version='3.0.0' THEN
    SELECT * INTO tariff FROM proxy_tariff_v3 WHERE release_id=NEW.release_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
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
      WHERE prior.release_id<>NEW.release_id AND prior.status='PUBLISHED'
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

INSERT INTO public.schema_migration(version) VALUES ('000029_catalog_tou_monthly_stop');
COMMIT;
