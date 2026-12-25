BEGIN;

-- One narrowly scoped path for removing a duplicate imported TOU release
-- when an identical approved base-table release remains. It is not the
-- general GEO/TOU deletion API.
GRANT SELECT,DELETE ON public.tou_plan_v3,public.tou_period_v3
  TO yhcpower_catalog_delete_owner;
GRANT SELECT ON public.tou_price_area_source TO yhcpower_catalog_delete_owner;

CREATE TABLE public.catalog_tou_exact_delete_ticket (
  transaction_id bigint NOT NULL,
  release_id uuid NOT NULL,
  object_id uuid NOT NULL,
  PRIMARY KEY (transaction_id,release_id)
);
ALTER TABLE public.catalog_tou_exact_delete_ticket OWNER TO yhcpower_app;
REVOKE ALL ON public.catalog_tou_exact_delete_ticket FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT,DELETE ON public.catalog_tou_exact_delete_ticket TO yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_tou_ticket_empty_at_commit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_tou_exact_delete_ticket
             WHERE transaction_id=NEW.transaction_id) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TICKET_NOT_CLEARED';
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.catalog_tou_ticket_empty_at_commit() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_ticket_empty_at_commit() FROM PUBLIC,yhcpower_runtime;
CREATE CONSTRAINT TRIGGER catalog_tou_ticket_commit_guard
  AFTER INSERT ON public.catalog_tou_exact_delete_ticket
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION public.catalog_tou_ticket_empty_at_commit();

CREATE FUNCTION public.catalog_tou_exact_delete_ticketed(target_release_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.catalog_tou_exact_delete_ticket ticket
    JOIN public.catalog_release release ON release.release_id=ticket.release_id
    JOIN public.catalog_object object ON object.object_id=release.object_id
    WHERE ticket.transaction_id=txid_current()
      AND ticket.release_id=target_release_id
      AND ticket.object_id=release.object_id
      AND release.status='INACTIVE' AND release.schema_version='3.0.0'
      AND object.category_code='TOU_PLAN'
  );
$$;
ALTER FUNCTION public.catalog_tou_exact_delete_ticketed(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_exact_delete_ticketed(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_tou_exact_delete_ticketed(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

-- Preserve the proxy deletion exception from 000018. Extend only the exact
-- ticket checks; direct published deletion remains forbidden.
CREATE OR REPLACE FUNCTION public.catalog_proxy_v22_exact_delete_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE current_status text;
BEGIN
  IF TG_TABLE_NAME='catalog_object' THEN
    IF OLD.category_code IN ('PROXY_TARIFF','TOU_PLAN')
      AND (
        (OLD.category_code='PROXY_TARIFF' AND EXISTS (
          SELECT 1 FROM public.catalog_proxy_v22_delete_ticket ticket
          WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id))
        OR
        (OLD.category_code='TOU_PLAN' AND EXISTS (
          SELECT 1 FROM public.catalog_tou_exact_delete_ticket ticket
          WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id))
      )
      AND NOT EXISTS (SELECT 1 FROM public.catalog_release WHERE object_id=OLD.object_id)
    THEN RETURN OLD; END IF;
    RAISE EXCEPTION USING MESSAGE='CATALOG_OBJECT_IMMUTABLE';
  END IF;
  SELECT status INTO current_status FROM public.catalog_release WHERE release_id=OLD.release_id;
  IF current_status='DRAFT' THEN RETURN OLD; END IF;
  IF public.catalog_proxy_v22_delete_ticketed(OLD.release_id)
    OR public.catalog_tou_exact_delete_ticketed(OLD.release_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
END;
$$;

-- 000011 had no immutable guard on the v3 TOU child tables. Close that
-- direct-write gap without blocking DRAFT edits or the exact ticketed delete.
CREATE FUNCTION public.catalog_tou_v3_payload_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE old_status text; new_status text;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT status INTO new_status FROM public.catalog_release WHERE release_id=NEW.release_id;
    IF new_status='DRAFT' THEN RETURN NEW; END IF;
  ELSIF TG_OP='UPDATE' THEN
    SELECT status INTO old_status FROM public.catalog_release WHERE release_id=OLD.release_id;
    SELECT status INTO new_status FROM public.catalog_release WHERE release_id=NEW.release_id;
    IF old_status='DRAFT' AND new_status='DRAFT' THEN RETURN NEW; END IF;
  ELSE
    SELECT status INTO old_status FROM public.catalog_release WHERE release_id=OLD.release_id;
    IF old_status='DRAFT' OR public.catalog_tou_exact_delete_ticketed(OLD.release_id) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
END;
$$;
ALTER FUNCTION public.catalog_tou_v3_payload_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_v3_payload_guard() FROM PUBLIC,yhcpower_runtime;
CREATE TRIGGER catalog_tou_plan_v3_payload_guard_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON public.tou_plan_v3
  FOR EACH ROW EXECUTE FUNCTION public.catalog_tou_v3_payload_guard();
CREATE TRIGGER catalog_tou_period_v3_payload_guard_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON public.tou_period_v3
  FOR EACH ROW EXECUTE FUNCTION public.catalog_tou_v3_payload_guard();

CREATE FUNCTION public.catalog_tou_duplicate_preview(target_release_id uuid,keep_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; kept record; target_periods jsonb; kept_periods jsonb;
  target_sources jsonb; kept_sources jsonb; target_source_count integer;
  kept_source_count integer; target_refs jsonb; snapshot jsonb;
BEGIN
  IF target_release_id IS NULL OR keep_release_id IS NULL
    OR target_release_id=keep_release_id THEN RETURN NULL; END IF;
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
    plan.price_area_object_id,plan.price_area_release_id,plan.display_name,
    plan.applicable_cities,plan.applicable_user_categories,plan.applicable_user_types
    INTO target
  FROM public.catalog_release release
  JOIN public.catalog_object object USING(object_id)
  JOIN public.tou_plan_v3 plan USING(release_id)
  WHERE release.release_id=target_release_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
    plan.price_area_object_id,plan.price_area_release_id,plan.display_name,
    plan.applicable_cities,plan.applicable_user_categories,plan.applicable_user_types
    INTO kept
  FROM public.catalog_release release
  JOIN public.catalog_object object USING(object_id)
  JOIN public.tou_plan_v3 plan USING(release_id)
  WHERE release.release_id=keep_release_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF target.status<>'PUBLISHED' OR kept.status<>'PUBLISHED'
    OR target.schema_version<>'3.0.0' OR kept.schema_version<>'3.0.0'
    OR target.category_code<>'TOU_PLAN' OR kept.category_code<>'TOU_PLAN'
    OR target.object_id=kept.object_id
    OR target.scope_type<>kept.scope_type
    OR target.owner_oem_id IS DISTINCT FROM kept.owner_oem_id
    OR target.price_area_object_id<>kept.price_area_object_id
    OR target.price_area_release_id<>kept.price_area_release_id
    OR target.valid_from<>kept.valid_from
    OR target.valid_to IS DISTINCT FROM kept.valid_to
    OR target.applicable_cities<>kept.applicable_cities
    OR target.applicable_user_categories<>kept.applicable_user_categories
    OR target.applicable_user_types<>kept.applicable_user_types
  THEN RETURN NULL; END IF;

  SELECT count(*),coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb)
    INTO target_source_count,target_sources
  FROM public.catalog_release_source source WHERE source.release_id=target_release_id;
  SELECT count(*),coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb)
    INTO kept_source_count,kept_sources
  FROM public.catalog_release_source source WHERE source.release_id=keep_release_id;
  IF target_source_count<>1 OR kept_source_count<>1
    OR target_sources->0->>'source_type_code'<>'IMPORTED_SOURCE_FILE'
    OR kept_sources->0->>'source_type_code'<>'APPROVED_BASE_TABLE'
    OR target_sources->0->>'source_version' IS DISTINCT FROM kept_sources->0->>'source_version'
    OR target_sources->0->>'sha256' IS DISTINCT FROM kept_sources->0->>'sha256'
    OR target_sources->0->>'sha256' IS NULL
  THEN RETURN NULL; END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(period)-'release_id' ORDER BY period.period_order),'[]'::jsonb)
    INTO target_periods FROM public.tou_period_v3 period WHERE period.release_id=target_release_id;
  SELECT coalesce(jsonb_agg(to_jsonb(period)-'release_id' ORDER BY period.period_order),'[]'::jsonb)
    INTO kept_periods FROM public.tou_period_v3 period WHERE period.release_id=keep_release_id;
  IF target_periods='[]'::jsonb OR target_periods<>kept_periods THEN RETURN NULL; END IF;

  target_refs := jsonb_build_object(
    'proxyTariffV3',(SELECT count(*) FROM public.proxy_tariff_v3 WHERE tou_plan_release_id=target_release_id),
    'reviewRelease',(SELECT count(*) FROM public.catalog_review_publication_release WHERE release_id=target_release_id),
    'reviewCandidate',(SELECT count(*) FROM public.catalog_review_publication_candidate WHERE release_id=target_release_id),
    'v22Base',(SELECT count(*) FROM public.proxy_tariff_v22_detail WHERE base_release_id=target_release_id)
  );
  snapshot := jsonb_build_object(
    'targetRelease',to_jsonb(target),'keepRelease',to_jsonb(kept),
    'targetSource',target_sources,'keepSource',kept_sources,
    'targetPeriods',target_periods,'keepPeriods',kept_periods,
    'targetReferences',target_refs
  );
  RETURN jsonb_build_object(
    'targetReleaseId',target_release_id,'keepReleaseId',keep_release_id,
    'targetObjectId',target.object_id,'keepObjectId',kept.object_id,
    'priceAreaObjectId',target.price_area_object_id,'validFrom',target.valid_from,
    'sourceVersion',target_sources->0->>'source_version',
    'sourceSha256',target_sources->0->>'sha256',
    'targetSourceType',target_sources->0->>'source_type_code',
    'keepSourceType',kept_sources->0->>'source_type_code',
    'targetDisplayName',target.display_name,'keepDisplayName',kept.display_name,
    'periodCount',jsonb_array_length(target_periods),
    'references',target_refs,'fingerprint',md5(snapshot::text)
  );
END;
$$;
ALTER FUNCTION public.catalog_tou_duplicate_preview(uuid,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_duplicate_preview(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_tou_duplicate_preview(uuid,uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

CREATE TABLE public.catalog_tou_exact_delete_audit (
  deletion_id uuid PRIMARY KEY,
  target_release_id uuid NOT NULL,
  keep_release_id uuid NOT NULL,
  target_object_id uuid NOT NULL,
  selection_fingerprint text NOT NULL,
  deleted_by uuid NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
ALTER TABLE public.catalog_tou_exact_delete_audit OWNER TO yhcpower_app;
REVOKE ALL ON public.catalog_tou_exact_delete_audit FROM PUBLIC,yhcpower_runtime;
GRANT INSERT ON public.catalog_tou_exact_delete_audit TO yhcpower_catalog_delete_owner;
CREATE TRIGGER catalog_tou_exact_delete_audit_immutable_trigger
  BEFORE UPDATE OR DELETE ON public.catalog_tou_exact_delete_audit
  FOR EACH ROW EXECUTE FUNCTION public.catalog_object_immutable();

CREATE FUNCTION public.catalog_dedup_tou_exact(
  target_release_id uuid,keep_release_id uuid,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE selection jsonb; target_object_id uuid; remaining_count integer;
BEGIN
  IF target_release_id<>'bdd1779f-5e02-5e0d-b199-a5a61f37a0d5'::uuid
    OR keep_release_id<>'36350fe4-2edc-5f1a-be9e-74f67dd24b97'::uuid THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND';
  END IF;
  selection := public.catalog_tou_duplicate_preview(target_release_id,keep_release_id);
  IF selection IS NULL THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  IF selection->>'targetObjectId'<>'3c567036-7848-50ec-bde1-d379a3394ede'
    OR selection->>'keepObjectId'<>'f0691946-5f21-51e8-80b9-46d8f7408e9d'
    OR selection->>'priceAreaObjectId'<>'e8b46d7a-109c-57b2-ae97-e41fd96d712b'
    OR selection->>'sourceVersion'<>'TJ-2025-B'
    OR selection->>'sourceSha256'<>'252d45a9e2907894bc20d6421862d6371fc745f3cc9f26fbb7a961c1de670b70' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  IF selection->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  target_object_id := (selection->>'targetObjectId')::uuid;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(jsonb_build_array(
    'TOU_PLAN',selection->>'priceAreaObjectId',selection->>'validFrom')::text,0));
  PERFORM object_id FROM public.catalog_object
    WHERE object_id IN (target_object_id,(selection->>'keepObjectId')::uuid)
    ORDER BY object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release
    WHERE release_id IN (target_release_id,keep_release_id)
    ORDER BY release_id FOR UPDATE;
  -- Published TOU payloads are immutable under catalog_tou_v3_payload_guard.
  -- Release FOR UPDATE locks prevent a new FK child while the fingerprint is
  -- rechecked; no broad UPDATE grant on TOU child tables is needed.
  PERFORM release_id,source_id FROM public.catalog_release_source
    WHERE release_id IN (target_release_id,keep_release_id)
    ORDER BY release_id,source_id FOR UPDATE;
  selection := public.catalog_tou_duplicate_preview(target_release_id,keep_release_id);
  IF selection IS NULL OR selection->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  IF selection->'references'<>'{"proxyTariffV3":0,"reviewRelease":0,"reviewCandidate":0,"v22Base":0}'::jsonb THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REFERENCED';
  END IF;
  SELECT count(*) INTO remaining_count FROM public.catalog_release WHERE object_id=target_object_id;
  IF remaining_count<>1 THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  INSERT INTO public.catalog_tou_exact_delete_ticket(transaction_id,release_id,object_id)
    VALUES (pg_catalog.txid_current(),target_release_id,target_object_id);
  UPDATE public.catalog_release SET status='INACTIVE'
    WHERE release_id=target_release_id AND status='PUBLISHED';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.tou_period_v3 WHERE release_id=target_release_id;
  DELETE FROM public.tou_plan_v3 WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release_source WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release WHERE release_id=target_release_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.catalog_object WHERE object_id=target_object_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.catalog_tou_exact_delete_ticket
    WHERE transaction_id=pg_catalog.txid_current() AND release_id=target_release_id;
  INSERT INTO public.catalog_tou_exact_delete_audit
    (deletion_id,target_release_id,keep_release_id,target_object_id,selection_fingerprint,deleted_by)
    VALUES (pg_catalog.gen_random_uuid(),target_release_id,keep_release_id,target_object_id,
      expected_fingerprint,actor_id);
  PERFORM * FROM public.bump_catalog_ui_generation(ARRAY['tou-plans']::text[]);
  RETURN jsonb_build_object('status','DELETED','targetReleaseId',target_release_id,
    'keepReleaseId',keep_release_id,'targetObjectId',target_object_id);
END;
$$;
ALTER FUNCTION public.catalog_dedup_tou_exact(uuid,uuid,text,uuid)
  OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_dedup_tou_exact(uuid,uuid,text,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_dedup_tou_exact(uuid,uuid,text,uuid) TO yhcpower_app;

INSERT INTO public.schema_migration(version) VALUES ('000020_tou_exact_dedup');
COMMIT;
