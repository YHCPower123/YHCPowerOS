BEGIN;

-- This is the general, exact TOU deletion path. It never chooses an old
-- candidate or another release as a replacement. A negative month boundary
-- is committed atomically with physical removal of the selected release.
CREATE TABLE public.catalog_tou_current_delete_audit (
  deletion_id uuid PRIMARY KEY,
  target_release_id uuid NOT NULL,
  target_object_id uuid NOT NULL,
  source_price_area_object_id uuid NOT NULL,
  selection_fingerprint text NOT NULL,
  deleted_by uuid NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
ALTER TABLE public.catalog_tou_current_delete_audit OWNER TO yhcpower_app;
REVOKE ALL ON public.catalog_tou_current_delete_audit FROM PUBLIC,yhcpower_runtime;
GRANT INSERT ON public.catalog_tou_current_delete_audit TO yhcpower_catalog_delete_owner;
GRANT SELECT ON public.price_area TO yhcpower_catalog_delete_owner;
-- Row-locking the shared mapping during the fingerprint recheck requires
-- UPDATE privilege; the role is NOLOGIN and callers only receive EXECUTE.
GRANT UPDATE ON public.tou_price_area_source TO yhcpower_catalog_delete_owner;
CREATE TRIGGER catalog_tou_current_delete_audit_immutable_trigger
  BEFORE UPDATE OR DELETE ON public.catalog_tou_current_delete_audit
  FOR EACH ROW EXECUTE FUNCTION public.catalog_object_immutable();

-- Publication and deletion serialize across all effective months of one
-- source area. The existing 000021 per-month uniqueness lock then runs after
-- this family lock, so all writers acquire the locks in the same order.
CREATE FUNCTION public.catalog_tou_family_publish_lock()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE category text; release_scope text; release_owner uuid; source_area uuid;
BEGIN
  IF NEW.schema_version <> '3.0.0' OR NOT (
    (OLD.status='DRAFT' AND NEW.status='PUBLISHED')
    OR (OLD.status='PUBLISHED' AND NEW.status='INACTIVE')
  ) THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id
    INTO category,release_scope,release_owner
  FROM public.catalog_object WHERE object_id=NEW.object_id;
  IF category <> 'TOU_PLAN' THEN RETURN NEW; END IF;
  IF OLD.status='PUBLISHED' AND NEW.status='INACTIVE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.catalog_tou_exact_delete_ticket ticket
                   WHERE ticket.transaction_id=txid_current()
                     AND ticket.release_id=OLD.release_id
                     AND ticket.object_id=OLD.object_id) THEN
      RAISE EXCEPTION USING MESSAGE='TOU_CURRENT_EXACT_DELETE_REQUIRED';
    END IF;
    RETURN NEW;
  END IF;
  SELECT price_area_object_id INTO source_area
  FROM public.tou_plan_v3 WHERE release_id=NEW.release_id;
  IF source_area IS NULL THEN RETURN NEW; END IF;
  IF NEW.valid_from AT TIME ZONE 'Asia/Shanghai'
     <> date_trunc('month',NEW.valid_from AT TIME ZONE 'Asia/Shanghai') THEN
    RAISE EXCEPTION USING MESSAGE='TOU_MONTH_START_REQUIRED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array('TOU_PLAN_FAMILY',release_scope,release_owner,source_area)::text,0));
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_tou_family_publish_lock() OWNER TO yhcpower_app;
CREATE TRIGGER catalog_tou_family_publish_lock_trigger
  BEFORE UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_tou_family_publish_lock();

CREATE FUNCTION public.catalog_tou_current_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; periods jsonb; sources jsonb; refs jsonb;
  mapped_targets jsonb; other_releases jsonb; object_release_count integer;
  next_formal_start timestamptz; gap_end timestamptz;
  aligned boolean; valid_to_aligned boolean; snapshot jsonb;
  source_area_status text;
BEGIN
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
    plan.price_area_object_id,plan.price_area_release_id,plan.display_name,
    plan.applicable_cities,plan.applicable_user_categories,plan.applicable_user_types
    INTO target
  FROM public.catalog_release release
  JOIN public.catalog_object object USING(object_id)
  JOIN public.tou_plan_v3 plan USING(release_id)
  WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
    AND release.schema_version='3.0.0' AND object.category_code='TOU_PLAN';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT count(*) INTO object_release_count FROM public.catalog_release
    WHERE object_id=target.object_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',release.release_id,
      'status',release.status,'validFrom',release.valid_from)
      ORDER BY release.valid_from,release.release_id),'[]'::jsonb)
    INTO other_releases FROM public.catalog_release release
    WHERE release.object_id=target.object_id AND release.release_id<>target_release_id;
  SELECT min(release.valid_from) INTO next_formal_start
    FROM public.tou_plan_v3 plan
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    WHERE plan.price_area_object_id=target.price_area_object_id
      AND release.release_id<>target_release_id AND release.status='PUBLISHED'
      AND release.schema_version='3.0.0'
      AND object.category_code='TOU_PLAN' AND object.scope_type=target.scope_type
      AND object.owner_oem_id IS NOT DISTINCT FROM target.owner_oem_id
      AND release.valid_from>target.valid_from;
  aligned := target.valid_from AT TIME ZONE 'Asia/Shanghai'
    = date_trunc('month',target.valid_from AT TIME ZONE 'Asia/Shanghai');
  valid_to_aligned := target.valid_to IS NULL OR target.valid_to AT TIME ZONE 'Asia/Shanghai'
    = date_trunc('month',target.valid_to AT TIME ZONE 'Asia/Shanghai');
  gap_end := CASE WHEN target.valid_to IS NULL THEN next_formal_start
                  WHEN next_formal_start IS NULL THEN target.valid_to
                  ELSE least(target.valid_to,next_formal_start) END;
  SELECT coalesce(jsonb_agg(to_jsonb(period) ORDER BY period.period_order),'[]'::jsonb)
    INTO periods FROM public.tou_period_v3 period WHERE period.release_id=target_release_id;
  SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb)
    INTO sources FROM public.catalog_release_source source WHERE source.release_id=target_release_id;
  SELECT coalesce(jsonb_agg(mapping.target_price_area_object_id ORDER BY mapping.target_price_area_object_id),'[]'::jsonb)
    INTO mapped_targets FROM public.tou_price_area_source mapping
    WHERE mapping.source_price_area_object_id=target.price_area_object_id;
  SELECT coalesce((SELECT release.status FROM public.catalog_release release
      JOIN public.price_area area USING(release_id)
      WHERE release.object_id=target.price_area_object_id
      ORDER BY CASE release.status WHEN 'PUBLISHED' THEN 0 WHEN 'INACTIVE' THEN 1 ELSE 2 END,
        release.version DESC LIMIT 1),'MISSING') INTO source_area_status;
  refs := jsonb_build_object(
    'proxyTariffV3',(SELECT count(*) FROM public.proxy_tariff_v3 WHERE tou_plan_release_id=target_release_id),
    'reviewRelease',(SELECT count(*) FROM public.catalog_review_publication_release WHERE release_id=target_release_id),
    'reviewCandidate',(SELECT count(*) FROM public.catalog_review_publication_candidate WHERE release_id=target_release_id),
    'v22Base',(SELECT count(*) FROM public.proxy_tariff_v22_detail WHERE base_release_id=target_release_id)
  );
  snapshot := jsonb_build_object('target',to_jsonb(target),'periods',periods,
    'sources',sources,'references',refs,'affectedTargets',mapped_targets,
    'otherReleases',other_releases,'nextFormalValidFrom',next_formal_start,
    'gapValidTo',gap_end,'validFromAligned',aligned,'validToAligned',valid_to_aligned,
    'sourcePriceAreaStatus',source_area_status);
  RETURN jsonb_build_object(
    'targetReleaseId',target_release_id,
    'targetObjectId',target.object_id,
    'scopeType',target.scope_type,
    'ownerOemId',target.owner_oem_id,
    'sourcePriceAreaObjectId',target.price_area_object_id,
    'sourcePriceAreaStatus',source_area_status,
    'validFrom',target.valid_from,
    'validTo',target.valid_to,
    'gapValidTo',gap_end,
    'validFromAligned',aligned,
    'validToAligned',valid_to_aligned,
    'periodCount',jsonb_array_length(periods),
    'sameObjectReleaseCount',object_release_count,
    'otherObjectReleases',other_releases,
    'affectedTargetPriceAreaObjectIds',mapped_targets,
    'references',refs,
    'blocked',NOT aligned OR NOT valid_to_aligned OR refs<>'{"proxyTariffV3":0,"reviewRelease":0,"reviewCandidate":0,"v22Base":0}'::jsonb,
    'fingerprint',md5(snapshot::text)
  );
END;
$$;
ALTER FUNCTION public.catalog_tou_current_delete_preview(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_current_delete_preview(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_tou_current_delete_preview(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_delete_tou_current_exact(
  target_release_id uuid,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; preview jsonb; deletion_id uuid; gap_start timestamptz;
  gap_end timestamptz;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT release.object_id,release.valid_from,object.scope_type,object.owner_oem_id,
    plan.price_area_object_id INTO target
  FROM public.catalog_release release
  JOIN public.catalog_object object USING(object_id)
  JOIN public.tou_plan_v3 plan USING(release_id)
  WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
    AND release.schema_version='3.0.0' AND object.category_code='TOU_PLAN';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    jsonb_build_array('TOU_PLAN_FAMILY',target.scope_type,target.owner_oem_id,
      target.price_area_object_id)::text,0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    jsonb_build_array('TOU_PLAN',target.scope_type,target.owner_oem_id,
      target.price_area_object_id,
      date_trunc('month',target.valid_from AT TIME ZONE 'Asia/Shanghai'))::text,0));
  -- A new shared-target mapping takes a foreign-key KEY SHARE on this area;
  -- this lock prevents an unpreviewed target from appearing before commit.
  PERFORM object_id FROM public.catalog_object
    WHERE object_id=target.price_area_object_id AND category_code='PRICE_AREA'
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  PERFORM object_id FROM public.catalog_object WHERE object_id=target.object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=target_release_id FOR UPDATE;
  -- Published TOU periods are immutable; locking the parent release prevents
  -- a new FK child while avoiding a broad UPDATE grant on period rows.
  PERFORM release_id,source_id FROM public.catalog_release_source
    WHERE release_id=target_release_id ORDER BY source_id FOR UPDATE;
  PERFORM target_price_area_object_id FROM public.tou_price_area_source
    WHERE source_price_area_object_id=target.price_area_object_id
    ORDER BY target_price_area_object_id FOR SHARE;
  preview := public.catalog_tou_current_delete_preview(target_release_id);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  IF (preview->>'blocked')::boolean THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_DEPENDENCIES_REQUIRE_ATOMIC_COMPOSITION';
  END IF;
  gap_start := target.valid_from;
  gap_end := (preview->>'gapValidTo')::timestamptz;
  INSERT INTO public.catalog_tou_exact_delete_ticket(transaction_id,release_id,object_id)
    VALUES (pg_catalog.txid_current(),target_release_id,target.object_id);
  UPDATE public.catalog_release SET status='INACTIVE'
    WHERE release_id=target_release_id AND status='PUBLISHED';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.tou_period_v3 WHERE release_id=target_release_id;
  DELETE FROM public.tou_plan_v3 WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release_source WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release WHERE release_id=target_release_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.catalog_object object WHERE object.object_id=target.object_id
    AND NOT EXISTS (SELECT 1 FROM public.catalog_release release
                    WHERE release.object_id=object.object_id);
  DELETE FROM public.catalog_tou_exact_delete_ticket
    WHERE transaction_id=pg_catalog.txid_current() AND release_id=target_release_id;
  deletion_id := pg_catalog.gen_random_uuid();
  INSERT INTO public.catalog_current_absence
    (absence_id,category_code,scope_type,owner_oem_id,business_key,valid_from,
     valid_to,deleted_release_id,deleted_by)
  VALUES (pg_catalog.gen_random_uuid(),'TOU_PLAN',target.scope_type,target.owner_oem_id,
    jsonb_build_object('sourcePriceAreaObjectId',target.price_area_object_id),
    gap_start,gap_end,target_release_id,actor_id);
  INSERT INTO public.catalog_tou_current_delete_audit
    (deletion_id,target_release_id,target_object_id,source_price_area_object_id,
     selection_fingerprint,deleted_by)
  VALUES (deletion_id,target_release_id,target.object_id,target.price_area_object_id,
    expected_fingerprint,actor_id);
  PERFORM * FROM public.bump_catalog_ui_generation(ARRAY['tou-plans']::text[]);
  RETURN jsonb_build_object('status','DELETED','targetReleaseId',target_release_id,
    'targetObjectId',target.object_id,'deletionId',deletion_id);
END;
$$;
ALTER FUNCTION public.catalog_delete_tou_current_exact(uuid,text,uuid)
  OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_delete_tou_current_exact(uuid,text,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_delete_tou_current_exact(uuid,text,uuid) TO yhcpower_app;

INSERT INTO public.schema_migration(version) VALUES ('000023_catalog_tou_current_delete');
COMMIT;
