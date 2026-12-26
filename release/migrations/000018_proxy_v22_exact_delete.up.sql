BEGIN;

-- The callable delete path is owned by a non-login, non-superuser role.
-- The API role receives EXECUTE only; it cannot write transient tickets or audit rows.
DO $bootstrap$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='yhcpower_catalog_delete_owner') THEN
    CREATE ROLE yhcpower_catalog_delete_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END
$bootstrap$;
GRANT USAGE ON SCHEMA public TO yhcpower_catalog_delete_owner;
GRANT SELECT,UPDATE,DELETE ON public.catalog_object,public.catalog_release,
  public.catalog_release_source,public.proxy_tariff_v3,public.proxy_tariff_rate_v3,
  public.proxy_tariff_component_v3,public.proxy_tariff_v22_detail
  TO yhcpower_catalog_delete_owner;
GRANT SELECT ON public.catalog_review_publication_release,
  public.catalog_review_publication_candidate,
  public.proxy_tariff_v5_key_publication TO yhcpower_catalog_delete_owner;
GRANT EXECUTE ON FUNCTION public.bump_catalog_ui_generation(text[]) TO yhcpower_catalog_delete_owner;

-- Only the fixed deletion function below may use these exact, transaction-bound
-- tickets. A ticket is removed before the function returns and cannot commit.
CREATE TABLE public.catalog_proxy_v22_delete_ticket (
  transaction_id bigint NOT NULL,
  release_id uuid NOT NULL,
  object_id uuid NOT NULL,
  PRIMARY KEY (transaction_id,release_id)
);
ALTER TABLE public.catalog_proxy_v22_delete_ticket OWNER TO yhcpower_app;
REVOKE ALL ON public.catalog_proxy_v22_delete_ticket FROM PUBLIC, yhcpower_runtime;
GRANT SELECT,INSERT,DELETE ON public.catalog_proxy_v22_delete_ticket TO yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_proxy_v22_ticket_empty_at_commit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_proxy_v22_delete_ticket
             WHERE transaction_id=NEW.transaction_id) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TICKET_NOT_CLEARED';
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.catalog_proxy_v22_ticket_empty_at_commit() OWNER TO yhcpower_app;
CREATE CONSTRAINT TRIGGER catalog_proxy_v22_ticket_commit_guard
  AFTER INSERT ON public.catalog_proxy_v22_delete_ticket
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.catalog_proxy_v22_ticket_empty_at_commit();

CREATE FUNCTION public.catalog_proxy_v22_delete_ticketed(target_release_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.catalog_proxy_v22_delete_ticket ticket
    JOIN public.catalog_release release ON release.release_id=ticket.release_id
    JOIN public.catalog_object object ON object.object_id=release.object_id
    WHERE ticket.transaction_id=txid_current()
      AND ticket.release_id=target_release_id
      AND ticket.object_id=release.object_id
      AND release.status='INACTIVE' AND release.schema_version='3.0.0'
      AND object.category_code='PROXY_TARIFF'
  );
$$;
ALTER FUNCTION public.catalog_proxy_v22_delete_ticketed(uuid) OWNER TO yhcpower_app;

CREATE FUNCTION public.catalog_proxy_v22_exact_delete_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE current_status text;
BEGIN
  IF TG_TABLE_NAME='catalog_object' THEN
    IF OLD.category_code='PROXY_TARIFF'
      AND EXISTS (SELECT 1 FROM public.catalog_proxy_v22_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id)
      AND NOT EXISTS (SELECT 1 FROM public.catalog_release WHERE object_id=OLD.object_id)
    THEN RETURN OLD; END IF;
    RAISE EXCEPTION USING MESSAGE='CATALOG_OBJECT_IMMUTABLE';
  END IF;
  SELECT status INTO current_status FROM public.catalog_release WHERE release_id=OLD.release_id;
  IF current_status='DRAFT' THEN RETURN OLD; END IF;
  IF public.catalog_proxy_v22_delete_ticketed(OLD.release_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
END;
$$;
ALTER FUNCTION public.catalog_proxy_v22_exact_delete_guard() OWNER TO yhcpower_app;

-- Leave every INSERT/UPDATE rule intact. Replace only DELETE handling with
-- the exact-ticket guard; direct deletion of unselected published rows stays blocked.
DROP TRIGGER catalog_release_guard_trigger ON catalog_release;
CREATE TRIGGER catalog_release_guard_trigger BEFORE INSERT OR UPDATE ON catalog_release
  FOR EACH ROW EXECUTE FUNCTION catalog_release_guard();
CREATE TRIGGER catalog_release_exact_delete_guard_trigger BEFORE DELETE ON catalog_release
  FOR EACH ROW EXECUTE FUNCTION catalog_proxy_v22_exact_delete_guard();

DROP TRIGGER catalog_release_source_guard_trigger ON catalog_release_source;
CREATE TRIGGER catalog_release_source_guard_trigger BEFORE INSERT OR UPDATE ON catalog_release_source
  FOR EACH ROW EXECUTE FUNCTION catalog_release_source_guard();
CREATE TRIGGER catalog_release_source_exact_delete_guard_trigger BEFORE DELETE ON catalog_release_source
  FOR EACH ROW EXECUTE FUNCTION catalog_proxy_v22_exact_delete_guard();

DROP TRIGGER catalog_object_immutable_trigger ON catalog_object;
CREATE TRIGGER catalog_object_immutable_trigger BEFORE UPDATE ON catalog_object
  FOR EACH ROW EXECUTE FUNCTION catalog_object_immutable();
CREATE TRIGGER catalog_object_exact_delete_guard_trigger BEFORE DELETE ON catalog_object
  FOR EACH ROW EXECUTE FUNCTION catalog_proxy_v22_exact_delete_guard();

DROP TRIGGER proxy_tariff_v22_main_immutable_trigger ON proxy_tariff_v3;
DROP TRIGGER proxy_tariff_v22_rate_immutable_trigger ON proxy_tariff_rate_v3;
DROP TRIGGER proxy_tariff_v22_component_immutable_trigger ON proxy_tariff_component_v3;
DROP TRIGGER proxy_tariff_v22_detail_immutable_trigger ON proxy_tariff_v22_detail;
CREATE TRIGGER proxy_tariff_v22_main_immutable_trigger BEFORE INSERT OR UPDATE ON proxy_tariff_v3
  FOR EACH ROW EXECUTE FUNCTION proxy_tariff_v22_immutable_payload();
CREATE TRIGGER proxy_tariff_v22_rate_immutable_trigger BEFORE INSERT OR UPDATE ON proxy_tariff_rate_v3
  FOR EACH ROW EXECUTE FUNCTION proxy_tariff_v22_immutable_payload();
CREATE TRIGGER proxy_tariff_v22_component_immutable_trigger BEFORE INSERT OR UPDATE ON proxy_tariff_component_v3
  FOR EACH ROW EXECUTE FUNCTION proxy_tariff_v22_immutable_payload();
CREATE TRIGGER proxy_tariff_v22_detail_immutable_trigger BEFORE INSERT OR UPDATE ON proxy_tariff_v22_detail
  FOR EACH ROW EXECUTE FUNCTION proxy_tariff_v22_immutable_payload();
CREATE TRIGGER proxy_tariff_v22_main_exact_delete_guard_trigger BEFORE DELETE ON proxy_tariff_v3
  FOR EACH ROW EXECUTE FUNCTION catalog_proxy_v22_exact_delete_guard();
CREATE TRIGGER proxy_tariff_v22_rate_exact_delete_guard_trigger BEFORE DELETE ON proxy_tariff_rate_v3
  FOR EACH ROW EXECUTE FUNCTION catalog_proxy_v22_exact_delete_guard();
CREATE TRIGGER proxy_tariff_v22_component_exact_delete_guard_trigger BEFORE DELETE ON proxy_tariff_component_v3
  FOR EACH ROW EXECUTE FUNCTION catalog_proxy_v22_exact_delete_guard();
CREATE TRIGGER proxy_tariff_v22_detail_exact_delete_guard_trigger BEFORE DELETE ON proxy_tariff_v22_detail
  FOR EACH ROW EXECUTE FUNCTION catalog_proxy_v22_exact_delete_guard();

CREATE FUNCTION public.catalog_proxy_v22_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
  WITH selected AS (
    SELECT object.scope_type,object.owner_oem_id,price.price_area_object_id,
      price.billing_period,price.user_category,price.user_type,price.billing_mode,
      price.voltage_level,price.tax_included
    FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    JOIN public.proxy_tariff_v3 price USING(release_id)
    JOIN public.proxy_tariff_v22_detail detail USING(release_id)
    WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
      AND release.schema_version='3.0.0' AND object.category_code='PROXY_TARIFF'
  ), matching_objects AS (
    SELECT DISTINCT release.object_id
    FROM selected target JOIN public.proxy_tariff_v3 price ON
      price.price_area_object_id=target.price_area_object_id
      AND price.billing_period IS NOT DISTINCT FROM target.billing_period
      AND price.user_category IS NOT DISTINCT FROM target.user_category
      AND price.user_type IS NOT DISTINCT FROM target.user_type
      AND price.billing_mode IS NOT DISTINCT FROM target.billing_mode
      AND price.voltage_level IS NOT DISTINCT FROM target.voltage_level
      AND price.tax_included=target.tax_included
    JOIN public.catalog_release release ON release.release_id=price.release_id
    JOIN public.proxy_tariff_v22_detail detail ON detail.release_id=release.release_id
    JOIN public.catalog_object object ON object.object_id=release.object_id
    WHERE release.status='PUBLISHED' AND release.schema_version='3.0.0'
      AND object.category_code='PROXY_TARIFF'
      AND object.scope_type=target.scope_type
      AND object.owner_oem_id IS NOT DISTINCT FROM target.owner_oem_id
  ), members AS (
    SELECT release.release_id,release.object_id,release.version,release.status,
      price.billing_period,price.price_area_object_id,price.user_category,
      price.user_type,price.billing_mode,price.voltage_level,
      detail.source_locator,detail.release_id IS NOT NULL AS is_v22,
      v5.release_id IS NOT NULL AS is_v5,
      jsonb_build_object('release',to_jsonb(release),'object',to_jsonb(object),
        'price',to_jsonb(price),'detail',to_jsonb(detail),'rates',rates.items,
        'components',components.items,'sources',sources.items,'v5',to_jsonb(v5)) AS snapshot
    FROM public.catalog_release release JOIN matching_objects member USING(object_id)
    JOIN public.catalog_object object USING(object_id)
    LEFT JOIN public.proxy_tariff_v3 price USING(release_id)
    LEFT JOIN public.proxy_tariff_v22_detail detail USING(release_id)
    LEFT JOIN public.proxy_tariff_v5_key_publication v5 USING(release_id)
    CROSS JOIN LATERAL (SELECT COALESCE(jsonb_agg(to_jsonb(rate) ORDER BY rate.tier_code),'[]'::jsonb) AS items
      FROM public.proxy_tariff_rate_v3 rate WHERE rate.release_id=release.release_id) rates
    CROSS JOIN LATERAL (SELECT COALESCE(jsonb_agg(to_jsonb(component) ORDER BY component.component_code),'[]'::jsonb) AS items
      FROM public.proxy_tariff_component_v3 component WHERE component.release_id=release.release_id) components
    CROSS JOIN LATERAL (SELECT COALESCE(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb) AS items
      FROM public.catalog_release_source source WHERE source.release_id=release.release_id) sources
  ), summary AS (
    SELECT array_agg(release_id ORDER BY release_id) AS release_ids,
      array_agg(DISTINCT object_id ORDER BY object_id) AS object_ids,
      count(*) FILTER(WHERE status='PUBLISHED') AS formal_count,
      count(*) FILTER(WHERE status='DRAFT') AS draft_count,
      bool_and(is_v22 AND NOT is_v5 AND billing_period IS NOT NULL) AS v22_only,
      jsonb_agg(jsonb_build_object('releaseId',release_id,'objectId',object_id,
        'version',version,'status',status,'billingPeriod',billing_period,
        'priceAreaObjectId',price_area_object_id,'userCategory',user_category,
        'userType',user_type,'billingMode',billing_mode,'voltageLevel',voltage_level,
        'sourceLocator',source_locator,'isV22',is_v22,'isV5',is_v5)
        ORDER BY release_id) AS rows,
      md5(string_agg(snapshot::text,'|' ORDER BY release_id)) AS fingerprint
    FROM members
  )
  SELECT CASE WHEN release_ids IS NULL THEN NULL ELSE jsonb_build_object(
    'targetReleaseId',target_release_id,'releaseIds',release_ids,
    'objectIds',object_ids,'formalCount',formal_count,'draftCount',draft_count,
    'v22Only',v22_only,'rows',rows,
    'fingerprint',fingerprint) END FROM summary;
$$;
ALTER FUNCTION public.catalog_proxy_v22_delete_preview(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_proxy_v22_delete_preview(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_proxy_v22_delete_preview(uuid) TO yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_proxy_v22_delete_preview(uuid) TO yhcpower_catalog_delete_owner;

-- Operational tombstone holds identity only, never prices or old candidates.
CREATE TABLE public.catalog_proxy_v22_delete_audit (
  deletion_id uuid PRIMARY KEY,
  target_release_id uuid NOT NULL,
  deleted_release_ids uuid[] NOT NULL,
  deleted_object_ids uuid[] NOT NULL,
  selection_fingerprint text NOT NULL,
  deleted_by uuid NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
ALTER TABLE public.catalog_proxy_v22_delete_audit OWNER TO yhcpower_app;
REVOKE ALL ON public.catalog_proxy_v22_delete_audit FROM PUBLIC, yhcpower_runtime;
GRANT INSERT ON public.catalog_proxy_v22_delete_audit TO yhcpower_catalog_delete_owner;
CREATE TRIGGER catalog_proxy_v22_delete_audit_immutable_trigger
  BEFORE UPDATE OR DELETE ON public.catalog_proxy_v22_delete_audit
  FOR EACH ROW EXECUTE FUNCTION public.catalog_object_immutable();

CREATE FUNCTION public.catalog_delete_proxy_v22_exact(
  target_release_id uuid, expected_fingerprint text, actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE preview jsonb; release_ids uuid[]; object_ids uuid[];
  target record; changed_count integer; deletion_id uuid;
BEGIN
  SELECT object.scope_type,object.owner_oem_id,price.price_area_object_id,
    price.billing_period,price.user_category,price.user_type,price.billing_mode,
    price.voltage_level,price.tax_included INTO target
  FROM public.catalog_release release JOIN public.catalog_object object USING(object_id)
  JOIN public.proxy_tariff_v3 price USING(release_id)
  JOIN public.proxy_tariff_v22_detail detail USING(release_id)
  WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
    AND release.schema_version='3.0.0' AND object.category_code='PROXY_TARIFF';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(jsonb_build_array(
    'PROXY_TARIFF',target.scope_type,target.owner_oem_id,target.price_area_object_id,
    target.billing_period,target.user_category,target.user_type,target.billing_mode,
    target.voltage_level,target.tax_included)::text,0));
  preview := public.catalog_proxy_v22_delete_preview(target_release_id);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  IF preview->>'v22Only' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_MIXED_HISTORY';
  END IF;
  SELECT array_agg(member.release_id_text::uuid ORDER BY member.release_id_text::uuid)
    INTO release_ids
    FROM jsonb_array_elements_text(preview->'releaseIds') AS member(release_id_text);
  SELECT array_agg(member.object_id_text::uuid ORDER BY member.object_id_text::uuid)
    INTO object_ids
    FROM jsonb_array_elements_text(preview->'objectIds') AS member(object_id_text);
  PERFORM object_id FROM public.catalog_object WHERE object_id=ANY(object_ids)
    ORDER BY object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=ANY(release_ids)
    ORDER BY release_id FOR UPDATE;
  -- Release locks stop new FK children; child locks stop edits to existing
  -- draft payloads between the second fingerprint check and deletion.
  PERFORM release_id FROM public.proxy_tariff_v3 WHERE release_id=ANY(release_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id FROM public.proxy_tariff_v22_detail WHERE release_id=ANY(release_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id,tier_code FROM public.proxy_tariff_rate_v3 WHERE release_id=ANY(release_ids)
    ORDER BY release_id,tier_code FOR UPDATE;
  PERFORM release_id,component_code FROM public.proxy_tariff_component_v3 WHERE release_id=ANY(release_ids)
    ORDER BY release_id,component_code FOR UPDATE;
  PERFORM release_id,source_id FROM public.catalog_release_source WHERE release_id=ANY(release_ids)
    ORDER BY release_id,source_id FOR UPDATE;
  IF public.catalog_proxy_v22_delete_preview(target_release_id)->>'fingerprint'
     IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  IF EXISTS (SELECT 1 FROM public.catalog_review_publication_release WHERE release_id=ANY(release_ids))
    OR EXISTS (SELECT 1 FROM public.catalog_review_publication_candidate WHERE release_id=ANY(release_ids))
    OR EXISTS (SELECT 1 FROM public.proxy_tariff_v22_detail WHERE base_release_id=ANY(release_ids)
               AND release_id<>ALL(release_ids)) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  INSERT INTO public.catalog_proxy_v22_delete_ticket(transaction_id,release_id,object_id)
    SELECT pg_catalog.txid_current(),release_id,object_id FROM public.catalog_release
    WHERE release_id=ANY(release_ids);
  UPDATE public.catalog_release SET status='INACTIVE'
    WHERE release_id=ANY(release_ids) AND status='PUBLISHED';
  DELETE FROM public.proxy_tariff_rate_v3 WHERE release_id=ANY(release_ids);
  DELETE FROM public.proxy_tariff_component_v3 WHERE release_id=ANY(release_ids);
  DELETE FROM public.proxy_tariff_v22_detail WHERE release_id=ANY(release_ids);
  DELETE FROM public.proxy_tariff_v3 WHERE release_id=ANY(release_ids);
  DELETE FROM public.catalog_release_source WHERE release_id=ANY(release_ids);
  DELETE FROM public.catalog_release WHERE release_id=ANY(release_ids);
  GET DIAGNOSTICS changed_count=ROW_COUNT;
  IF changed_count<>cardinality(release_ids) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  DELETE FROM public.catalog_object object WHERE object.object_id=ANY(object_ids)
    AND NOT EXISTS (SELECT 1 FROM public.catalog_release release WHERE release.object_id=object.object_id);
  DELETE FROM public.catalog_proxy_v22_delete_ticket WHERE transaction_id=pg_catalog.txid_current();
  deletion_id := pg_catalog.gen_random_uuid();
  INSERT INTO public.catalog_proxy_v22_delete_audit
    (deletion_id,target_release_id,deleted_release_ids,deleted_object_ids,selection_fingerprint,deleted_by)
  VALUES (deletion_id,target_release_id,release_ids,object_ids,expected_fingerprint,actor_id);
  PERFORM * FROM public.bump_catalog_ui_generation(ARRAY['proxy-tariffs']::text[]);
  RETURN jsonb_build_object('status','DELETED','releaseIds',to_jsonb(release_ids),
    'objectIds',to_jsonb(object_ids),'deletionId',deletion_id);
END;
$$;
ALTER FUNCTION public.catalog_delete_proxy_v22_exact(uuid,text,uuid) OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_delete_proxy_v22_exact(uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_delete_proxy_v22_exact(uuid,text,uuid) TO yhcpower_runtime;

-- Called inside the V22 review publish transaction after the replacement is
-- published. The replacement stays; every superseded release of that exact
-- catalog object is physically removed instead of accumulating INACTIVE rows.
CREATE FUNCTION public.catalog_purge_proxy_v22_superseded(
  keep_release_id uuid, expected_base_release_id uuid, actor_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target_object_id uuid; old_ids uuid[]; old_count integer;
BEGIN
  SELECT release.object_id INTO target_object_id
  FROM public.catalog_release release
  JOIN public.catalog_object object USING(object_id)
  JOIN public.proxy_tariff_v22_detail detail USING(release_id)
  WHERE release.release_id=keep_release_id AND release.status='PUBLISHED'
    AND release.schema_version='3.0.0' AND object.category_code='PROXY_TARIFF';
  IF target_object_id IS NULL THEN RAISE EXCEPTION USING MESSAGE='CATALOG_REPLACEMENT_NOT_PUBLISHED'; END IF;
  PERFORM object_id FROM public.catalog_object WHERE object_id=target_object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE object_id=target_object_id
    ORDER BY release_id FOR UPDATE;
  SELECT array_agg(release.release_id ORDER BY release.release_id),count(*)
    INTO old_ids,old_count
  FROM public.catalog_release release
  LEFT JOIN public.proxy_tariff_v22_detail detail USING(release_id)
  LEFT JOIN public.proxy_tariff_v5_key_publication v5 USING(release_id)
  WHERE release.object_id=target_object_id AND release.release_id<>keep_release_id
    AND detail.release_id IS NOT NULL AND v5.release_id IS NULL
    AND release.schema_version='3.0.0' AND release.status IN ('INACTIVE','DRAFT');
  IF old_ids IS NULL OR expected_base_release_id<>ALL(old_ids)
    OR old_count<>(SELECT count(*) FROM public.catalog_release
                   WHERE object_id=target_object_id AND release_id<>keep_release_id)
  THEN RAISE EXCEPTION USING MESSAGE='CATALOG_REPLACEMENT_HISTORY_CHANGED'; END IF;
  IF EXISTS (SELECT 1 FROM public.proxy_tariff_v22_detail
             WHERE base_release_id=ANY(old_ids) AND release_id<>ALL(old_ids))
    OR EXISTS (SELECT 1 FROM public.catalog_review_publication_release WHERE release_id=ANY(old_ids))
    OR EXISTS (SELECT 1 FROM public.catalog_review_publication_candidate WHERE release_id=ANY(old_ids))
  THEN RAISE EXCEPTION USING MESSAGE='CATALOG_REPLACEMENT_REFERENCED'; END IF;
  INSERT INTO public.catalog_proxy_v22_delete_ticket(transaction_id,release_id,object_id)
    SELECT pg_catalog.txid_current(),release_id,object_id FROM public.catalog_release
    WHERE release_id=ANY(old_ids);
  DELETE FROM public.proxy_tariff_rate_v3 WHERE release_id=ANY(old_ids);
  DELETE FROM public.proxy_tariff_component_v3 WHERE release_id=ANY(old_ids);
  DELETE FROM public.proxy_tariff_v22_detail WHERE release_id=ANY(old_ids);
  DELETE FROM public.proxy_tariff_v3 WHERE release_id=ANY(old_ids);
  DELETE FROM public.catalog_release_source WHERE release_id=ANY(old_ids);
  DELETE FROM public.catalog_release WHERE release_id=ANY(old_ids);
  GET DIAGNOSTICS old_count=ROW_COUNT;
  IF old_count<>cardinality(old_ids) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_REPLACEMENT_HISTORY_CHANGED';
  END IF;
  DELETE FROM public.catalog_proxy_v22_delete_ticket WHERE transaction_id=pg_catalog.txid_current();
  INSERT INTO public.catalog_proxy_v22_delete_audit
    (deletion_id,target_release_id,deleted_release_ids,deleted_object_ids,selection_fingerprint,deleted_by)
  VALUES (pg_catalog.gen_random_uuid(),expected_base_release_id,old_ids,
    ARRAY[target_object_id],md5(old_ids::text),actor_id);
  RETURN old_count;
END;
$$;
ALTER FUNCTION public.catalog_purge_proxy_v22_superseded(uuid,uuid,uuid) OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_purge_proxy_v22_superseded(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_purge_proxy_v22_superseded(uuid,uuid,uuid) TO yhcpower_runtime;

INSERT INTO schema_migration(version) VALUES ('000018_proxy_v22_exact_delete');
COMMIT;
