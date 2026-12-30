BEGIN;

-- Extend the existing exact-delete mechanism only to the two GEO identities.
-- Other catalog types keep their existing tickets and guards.
ALTER TABLE public.catalog_current_absence
  DROP CONSTRAINT catalog_current_absence_category_code_check;
ALTER TABLE public.catalog_current_absence
  ADD CONSTRAINT catalog_current_absence_category_code_check
  CHECK (category_code IN ('TOU_PLAN','ADMIN_REGION','PRICE_AREA','REGION_PRICE_AREA_BINDING'));
-- A deletion boundary copies the published release's precise UTC instant.
-- The former Shanghai-only month CHECK rejects a valid Vietnam month.  Keep
-- the precise-window CHECK and require a typed TOU source identity instead;
-- the consumer interprets the instant in its configured country time zone.
ALTER TABLE public.catalog_current_absence
  DROP CONSTRAINT catalog_current_absence_tou_month_ck,
  ADD CONSTRAINT catalog_current_absence_tou_source_key_ck CHECK (
    category_code<>'TOU_PLAN' OR
    (business_key ? 'sourcePriceAreaObjectId'
      AND jsonb_typeof(business_key->'sourcePriceAreaObjectId')='string'
      AND (business_key->>'sourcePriceAreaObjectId') ~
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  );
-- Cross-owner references retain their UUID without retaining a formal record.
-- An anchor contains no business value, status or release payload and is
-- never consulted as a substitute for a live formal catalog object.
CREATE TABLE public.catalog_reference_object (
  object_id uuid PRIMARY KEY
);
CREATE TABLE public.catalog_reference_release (
  release_id uuid PRIMARY KEY
);
ALTER TABLE public.catalog_reference_object OWNER TO yhcpower_app;
ALTER TABLE public.catalog_reference_release OWNER TO yhcpower_app;
REVOKE ALL ON public.catalog_reference_object,public.catalog_reference_release
  FROM PUBLIC,yhcpower_runtime;
INSERT INTO public.catalog_reference_object(object_id)
  SELECT object_id FROM public.catalog_object;
INSERT INTO public.catalog_reference_release(release_id)
  SELECT release_id FROM public.catalog_release;

CREATE FUNCTION public.catalog_reference_anchor_on_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME='catalog_object' THEN
    INSERT INTO public.catalog_reference_object(object_id) VALUES (NEW.object_id);
  ELSE
    INSERT INTO public.catalog_reference_release(release_id) VALUES (NEW.release_id);
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_reference_anchor_on_insert() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_reference_anchor_on_insert()
  FROM PUBLIC,yhcpower_runtime;
CREATE TRIGGER catalog_object_reference_anchor_insert
  AFTER INSERT ON public.catalog_object FOR EACH ROW
  EXECUTE FUNCTION public.catalog_reference_anchor_on_insert();
CREATE TRIGGER catalog_release_reference_anchor_insert
  AFTER INSERT ON public.catalog_release FOR EACH ROW
  EXECUTE FUNCTION public.catalog_reference_anchor_on_insert();

ALTER TABLE public.tou_price_area_source
  DROP CONSTRAINT tou_price_area_source_source_price_area_object_id_fkey,
  ADD CONSTRAINT tou_price_area_source_source_anchor_fkey
    FOREIGN KEY(source_price_area_object_id)
    REFERENCES public.catalog_reference_object(object_id);
ALTER TABLE public.proxy_tariff_v22_detail
  DROP CONSTRAINT proxy_tariff_v22_detail_base_release_id_fkey,
  ADD CONSTRAINT proxy_tariff_v22_detail_base_anchor_fkey
    FOREIGN KEY(base_release_id)
    REFERENCES public.catalog_reference_release(release_id);
ALTER TABLE public.proxy_tariff_v3
  DROP CONSTRAINT proxy_tariff_v3_tou_plan_release_id_fkey,
  ADD CONSTRAINT proxy_tariff_v3_tou_plan_anchor_fkey
    FOREIGN KEY(tou_plan_release_id)
    REFERENCES public.catalog_reference_release(release_id);
-- Existing references may outlive a deleted target, but a new or changed
-- reference must still point at a live catalog record, not merely an anchor.
CREATE FUNCTION public.catalog_reference_live_target_guard()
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
    IF target_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.catalog_release release
      JOIN public.catalog_object object USING(object_id)
      WHERE release.release_id=target_id AND object.category_code='TOU_PLAN') THEN
      RAISE EXCEPTION USING MESSAGE='CATALOG_REFERENCE_TARGET_MISSING';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_reference_live_target_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_reference_live_target_guard()
  FROM PUBLIC,yhcpower_runtime;
CREATE TRIGGER tou_source_live_target_guard
  BEFORE INSERT OR UPDATE OF source_price_area_object_id
  ON public.tou_price_area_source FOR EACH ROW
  EXECUTE FUNCTION public.catalog_reference_live_target_guard();
CREATE TRIGGER proxy_base_live_target_guard
  BEFORE INSERT OR UPDATE OF base_release_id
  ON public.proxy_tariff_v22_detail FOR EACH ROW
  EXECUTE FUNCTION public.catalog_reference_live_target_guard();
CREATE TRIGGER proxy_tou_live_target_guard
  BEFORE INSERT OR UPDATE OF tou_plan_release_id
  ON public.proxy_tariff_v3 FOR EACH ROW
  EXECUTE FUNCTION public.catalog_reference_live_target_guard();
GRANT SELECT,DELETE ON public.admin_region,public.price_area
  TO yhcpower_catalog_delete_owner;
GRANT UPDATE ON public.admin_region,public.price_area,
  public.region_price_area_binding_v2,public.tou_plan_v3,public.tou_period_v3,
  public.tou_plan_v4,public.tou_period_v4 TO yhcpower_catalog_delete_owner;
GRANT SELECT ON public.tou_price_area_source TO yhcpower_app;
GRANT DELETE ON public.tou_price_area_source TO yhcpower_catalog_delete_owner;
GRANT SELECT ON public.tou_v4_boundary,public.catalog_tou_monthly_stop TO yhcpower_app;
GRANT SELECT,DELETE ON public.catalog_tou_monthly_stop TO yhcpower_catalog_delete_owner;

CREATE TABLE public.catalog_geo_base_delete_ticket (
  transaction_id bigint NOT NULL,
  release_id uuid NOT NULL,
  object_id uuid NOT NULL,
  PRIMARY KEY (transaction_id,release_id)
);
ALTER TABLE public.catalog_geo_base_delete_ticket OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON public.catalog_geo_base_delete_ticket FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT,DELETE ON public.catalog_geo_base_delete_ticket TO yhcpower_catalog_delete_owner;
GRANT SELECT ON public.catalog_geo_base_delete_ticket TO yhcpower_app;

CREATE FUNCTION public.catalog_geo_base_ticket_empty_at_commit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_geo_base_delete_ticket
             WHERE transaction_id=NEW.transaction_id) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TICKET_NOT_CLEARED';
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.catalog_geo_base_ticket_empty_at_commit() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_geo_base_ticket_empty_at_commit() FROM PUBLIC,yhcpower_runtime;
CREATE CONSTRAINT TRIGGER catalog_geo_base_ticket_commit_guard
  AFTER INSERT ON public.catalog_geo_base_delete_ticket
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION public.catalog_geo_base_ticket_empty_at_commit();

CREATE FUNCTION public.catalog_geo_base_delete_ticketed(target_release_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.catalog_geo_base_delete_ticket ticket
    JOIN public.catalog_release release ON release.release_id=ticket.release_id
    JOIN public.catalog_object object ON object.object_id=release.object_id
    WHERE ticket.transaction_id=txid_current()
      AND ticket.release_id=target_release_id AND ticket.object_id=release.object_id
      AND release.status='INACTIVE'
      AND object.category_code IN ('ADMIN_REGION','PRICE_AREA')
  );
$$;
ALTER FUNCTION public.catalog_geo_base_delete_ticketed(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_geo_base_delete_ticketed(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_geo_base_delete_ticketed(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_geo_composite_review_ticketed(target_release_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.catalog_geo_base_delete_ticket ticket
    WHERE ticket.transaction_id=txid_current()
      AND ticket.release_id=target_release_id
  );
$$;
ALTER FUNCTION public.catalog_geo_composite_review_ticketed(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_geo_composite_review_ticketed(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_geo_composite_review_ticketed(uuid)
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
      OR (OLD.category_code IN ('ADMIN_REGION','PRICE_AREA') AND EXISTS (
        SELECT 1 FROM public.catalog_geo_base_delete_ticket ticket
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
    OR public.catalog_retail_tou_delete_ticketed(OLD.release_id)
    OR public.catalog_geo_base_delete_ticketed(OLD.release_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
END;
$$;

CREATE OR REPLACE FUNCTION public.geo_grid_payload_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_status text;
BEGIN
  IF TG_OP='UPDATE' THEN
    SELECT status INTO parent_status FROM public.catalog_release WHERE release_id=OLD.release_id;
    IF parent_status IN ('PUBLISHED','INACTIVE') THEN
      RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN
    SELECT status INTO parent_status FROM public.catalog_release WHERE release_id=OLD.release_id;
    IF parent_status IN ('PUBLISHED','INACTIVE')
      AND NOT ((TG_TABLE_NAME='region_price_area_binding_v2'
                AND public.catalog_geo_binding_delete_ticketed(OLD.release_id))
               OR (TG_TABLE_NAME IN ('admin_region','price_area')
                AND public.catalog_geo_base_delete_ticketed(OLD.release_id))) THEN
      RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
    END IF;
    RETURN OLD;
  END IF;
  SELECT status INTO parent_status FROM public.catalog_release WHERE release_id=NEW.release_id;
  IF parent_status IS DISTINCT FROM 'DRAFT' THEN
    IF parent_status IN ('PUBLISHED','INACTIVE') THEN
      RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
    END IF;
    RAISE EXCEPTION USING MESSAGE='ILLEGAL_STATE_TRANSITION';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.catalog_review_publication_append_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' AND TG_TABLE_NAME IN
    ('catalog_review_publication_release','catalog_review_publication_candidate') THEN
    IF public.catalog_tou_exact_delete_ticketed(OLD.release_id)
       OR public.catalog_proxy_v22_delete_ticketed(OLD.release_id)
       OR public.catalog_retail_tou_delete_ticketed(OLD.release_id)
       OR public.catalog_geo_base_delete_ticketed(OLD.release_id)
       OR public.catalog_geo_composite_review_ticketed(OLD.release_id) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING MESSAGE='CATALOG_REVIEW_PUBLICATION_APPEND_ONLY';
END;
$$;

CREATE TABLE public.catalog_geo_base_delete_audit (
  deletion_id uuid PRIMARY KEY,
  target_release_id uuid NOT NULL,
  target_object_id uuid NOT NULL,
  category_code text NOT NULL CHECK (category_code IN ('ADMIN_REGION','PRICE_AREA')),
  deleted_base_release_ids uuid[] NOT NULL,
  dependent_release_ids uuid[] NOT NULL,
  selection_fingerprint text NOT NULL,
  deleted_by uuid NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
ALTER TABLE public.catalog_geo_base_delete_audit OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON public.catalog_geo_base_delete_audit FROM PUBLIC,yhcpower_runtime;
GRANT INSERT ON public.catalog_geo_base_delete_audit TO yhcpower_catalog_delete_owner;
GRANT SELECT (target_object_id,category_code)
  ON public.catalog_geo_base_delete_audit TO yhcpower_runtime,yhcpower_app;
CREATE TRIGGER catalog_geo_base_delete_audit_immutable_trigger
  BEFORE UPDATE OR DELETE ON public.catalog_geo_base_delete_audit
  FOR EACH ROW EXECUTE FUNCTION public.catalog_object_immutable();

-- Month alignment is a publication invariant, not a deletion condition.
-- Keep dependency and fingerprint checks, without looking up a country.
CREATE OR REPLACE FUNCTION public.catalog_tou_current_delete_preview(selected_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE original jsonb; stops jsonb; amended jsonb;
BEGIN
  original:=public.catalog_tou_current_delete_preview_before_stop(selected_release_id);
  IF original IS NULL THEN RETURN NULL; END IF;
  original:=jsonb_set(original,'{validFromAligned}','true'::jsonb);
  original:=jsonb_set(original,'{validToAligned}','true'::jsonb);
  -- Other owners retain only the reference UUID; they are not in this
  -- release's deletion closure.  Review memberships remain exact blockers.
  original:=jsonb_set(original,'{blocked}',to_jsonb(
    coalesce((original->'references'->>'reviewRelease')::integer,0)>0
    OR coalesce((original->'references'->>'reviewCandidate')::integer,0)>0));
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

-- The exact tariff group owns its releases and numeric rows, not another
-- area's revision reference to one of those releases.  Keep the latter UUID
-- anchored and do not modify the independent tariff row.
CREATE OR REPLACE FUNCTION public.catalog_delete_proxy_v22_exact(
  target_release_id uuid, expected_fingerprint text, actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE preview jsonb; release_ids uuid[]; object_ids uuid[];
  target record; changed_count integer; deletion_id uuid;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT object.scope_type,object.owner_oem_id,price.price_area_object_id,
    price.billing_period,price.user_category,price.user_type,price.billing_mode,
    price.voltage_level,price.tax_included INTO target
  FROM public.catalog_release release JOIN public.catalog_object object USING(object_id)
  JOIN public.proxy_tariff_v3 price USING(release_id)
  JOIN public.proxy_tariff_v22_detail detail USING(release_id)
  WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
    AND release.schema_version='3.0.0' AND object.category_code='PROXY_TARIFF';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(
    'PROXY_TARIFF',target.scope_type,target.owner_oem_id,target.price_area_object_id,
    target.billing_period,target.user_category,target.user_type,target.billing_mode,
    target.voltage_level,target.tax_included)::text,0));
  preview:=public.catalog_proxy_v22_delete_preview(target_release_id);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  IF preview->>'v22Only' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_MIXED_HISTORY';
  END IF;
  SELECT array_agg(item.value::uuid ORDER BY item.value::uuid) INTO release_ids
    FROM jsonb_array_elements_text(preview->'releaseIds') item(value);
  SELECT array_agg(item.value::uuid ORDER BY item.value::uuid) INTO object_ids
    FROM jsonb_array_elements_text(preview->'objectIds') item(value);
  PERFORM object_id FROM public.catalog_object WHERE object_id=ANY(object_ids)
    ORDER BY object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=ANY(release_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id FROM public.proxy_tariff_v3 WHERE release_id=ANY(release_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id FROM public.proxy_tariff_v22_detail WHERE release_id=ANY(release_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id,tier_code FROM public.proxy_tariff_rate_v3
    WHERE release_id=ANY(release_ids) ORDER BY release_id,tier_code FOR UPDATE;
  PERFORM release_id,component_code FROM public.proxy_tariff_component_v3
    WHERE release_id=ANY(release_ids) ORDER BY release_id,component_code FOR UPDATE;
  PERFORM release_id,source_id FROM public.catalog_release_source
    WHERE release_id=ANY(release_ids) ORDER BY release_id,source_id FOR UPDATE;
  IF public.catalog_proxy_v22_delete_preview(target_release_id)->>'fingerprint'
     IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  IF EXISTS (SELECT 1 FROM public.catalog_review_publication_release
      WHERE release_id=ANY(release_ids))
    OR EXISTS (SELECT 1 FROM public.catalog_review_publication_candidate
      WHERE release_id=ANY(release_ids)) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  INSERT INTO public.catalog_proxy_v22_delete_ticket(transaction_id,release_id,object_id)
    SELECT txid_current(),release_id,object_id FROM public.catalog_release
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
    AND NOT EXISTS (SELECT 1 FROM public.catalog_release release
      WHERE release.object_id=object.object_id);
  DELETE FROM public.catalog_proxy_v22_delete_ticket
    WHERE transaction_id=txid_current();
  deletion_id:=gen_random_uuid();
  INSERT INTO public.catalog_proxy_v22_delete_audit
    (deletion_id,target_release_id,deleted_release_ids,deleted_object_ids,
     selection_fingerprint,deleted_by)
  VALUES (deletion_id,target_release_id,release_ids,object_ids,expected_fingerprint,actor_id);
  PERFORM public.bump_catalog_ui_generation(ARRAY['proxy-tariffs']::text[]);
  RETURN jsonb_build_object('status','DELETED','releaseIds',to_jsonb(release_ids),
    'objectIds',to_jsonb(object_ids),'deletionId',deletion_id);
END;
$$;

CREATE FUNCTION public.catalog_geo_base_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; dependents jsonb; tou_dependents jsonb;
  tou_v4_dependents jsonb; proxy_dependents jsonb;
  draft_proxy_dependents jsonb;
  retail_dependents jsonb;
  shared_tou_targets jsonb; assigned_tou_sources jsonb;
  blockers jsonb; sources jsonb;
  review_refs jsonb; other_releases jsonb; area_releases jsonb;
  area_payloads jsonb;
  logical_refs jsonb; cross_area_refs jsonb; snapshot jsonb;
  next_start timestamptz; absence_start timestamptz;
BEGIN
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
    region.region_code,area.price_area_code,
    coalesce(region.region_code,area.price_area_code) AS business_code
    INTO target FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    LEFT JOIN public.admin_region region USING(release_id)
    LEFT JOIN public.price_area area USING(release_id)
    WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
      AND object.category_code IN ('ADMIN_REGION','PRICE_AREA');
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT min(release.valid_from) INTO next_start
    FROM public.catalog_release release
    WHERE release.object_id=target.object_id AND release.release_id<>target_release_id
      AND release.status='PUBLISHED' AND release.valid_from>target.valid_from;
  SELECT coalesce(jsonb_agg(to_jsonb(release) ORDER BY release.valid_from,release.release_id),'[]'::jsonb),
         min(release.valid_from)
    INTO area_releases,absence_start FROM public.catalog_release release
    WHERE release.object_id=target.object_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('release',to_jsonb(release),
      'priceArea',to_jsonb(area),'adminRegion',to_jsonb(region),
      'sources',sources.items) ORDER BY release.valid_from,release.release_id),'[]'::jsonb)
    INTO area_payloads FROM public.catalog_release release
    LEFT JOIN public.price_area area USING(release_id)
    LEFT JOIN public.admin_region region USING(release_id)
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb) AS items
      FROM public.catalog_release_source source WHERE source.release_id=release.release_id) sources
    WHERE release.object_id=target.object_id;
  IF target.category_code='PRICE_AREA' THEN next_start:=NULL; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',binding.release_id,
      'status',release.status,'preview',CASE WHEN release.status='PUBLISHED'
        THEN public.catalog_geo_binding_delete_preview(binding.release_id)
        ELSE jsonb_build_object('release',to_jsonb(release),'object',to_jsonb(object),
          'binding',to_jsonb(binding),'sources',sources.items) END)
      ORDER BY binding.release_id),'[]'::jsonb)
    INTO dependents FROM public.region_price_area_binding_v2 binding
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb) AS items
      FROM public.catalog_release_source source WHERE source.release_id=release.release_id) sources
    WHERE (target.category_code='ADMIN_REGION' AND binding.region_object_id=target.object_id)
       OR (target.category_code='PRICE_AREA' AND binding.price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',plan.release_id,
      'status',release.status,'preview',CASE WHEN release.status='PUBLISHED'
        THEN public.catalog_tou_current_delete_preview(plan.release_id)
        ELSE jsonb_build_object('release',to_jsonb(release),'object',to_jsonb(object),
          'plan',to_jsonb(plan),'periods',periods.items,'sources',sources.items) END)
      ORDER BY release.valid_from,plan.release_id),'[]'::jsonb)
    INTO tou_dependents FROM public.tou_plan_v3 plan
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(period) ORDER BY period.period_order),'[]'::jsonb) AS items
      FROM public.tou_period_v3 period WHERE period.release_id=release.release_id) periods
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb) AS items
      FROM public.catalog_release_source source WHERE source.release_id=release.release_id) sources
    WHERE target.category_code='PRICE_AREA'
      AND (plan.price_area_release_id=target_release_id OR plan.price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',plan.release_id,
      'status',release.status,'preview',CASE WHEN release.status='PUBLISHED'
        THEN public.catalog_tou_v4_current_delete_preview(plan.release_id)
        ELSE jsonb_build_object('release',to_jsonb(release),'object',to_jsonb(object),
          'plan',to_jsonb(plan),'periods',periods.items,'sources',sources.items) END)
      ORDER BY release.valid_from,plan.release_id),'[]'::jsonb)
    INTO tou_v4_dependents FROM public.tou_plan_v4 plan
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(period) ORDER BY period.period_order),'[]'::jsonb) AS items
      FROM public.tou_period_v4 period WHERE period.release_id=release.release_id) periods
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb) AS items
      FROM public.catalog_release_source source WHERE source.release_id=release.release_id) sources
    WHERE target.category_code='PRICE_AREA'
      AND (plan.price_area_release_id=target_release_id OR plan.price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',price.release_id,
      'preview',public.catalog_proxy_v22_delete_preview(price.release_id))
      ORDER BY price.release_id),'[]'::jsonb)
    INTO proxy_dependents FROM public.proxy_tariff_v3 price
    JOIN public.catalog_release release USING(release_id)
    JOIN public.proxy_tariff_v22_detail detail USING(release_id)
    WHERE target.category_code='PRICE_AREA' AND release.status='PUBLISHED'
      AND (price.price_area_release_id=target_release_id OR price.price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'releaseId',release.release_id,'objectId',release.object_id,
      'status',release.status,'release',to_jsonb(release),'object',to_jsonb(object),
      'price',to_jsonb(price),'detail',to_jsonb(detail),
      'rates',rates.items,'components',components.items,'sources',sources.items)
      ORDER BY release.release_id),'[]'::jsonb)
    INTO draft_proxy_dependents FROM public.proxy_tariff_v3 price
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    JOIN public.proxy_tariff_v22_detail detail USING(release_id)
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(rate) ORDER BY rate.tier_code),'[]'::jsonb) AS items
      FROM public.proxy_tariff_rate_v3 rate WHERE rate.release_id=release.release_id) rates
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(component) ORDER BY component.component_code),'[]'::jsonb) AS items
      FROM public.proxy_tariff_component_v3 component WHERE component.release_id=release.release_id) components
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb) AS items
      FROM public.catalog_release_source source WHERE source.release_id=release.release_id) sources
    WHERE target.category_code='PRICE_AREA' AND release.status<>'PUBLISHED'
      AND (price.price_area_release_id=target_release_id OR price.price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',price.release_id,
      'status',release.status,'preview',CASE WHEN release.status='PUBLISHED'
        THEN public.catalog_retail_tou_delete_preview(price.release_id)
        ELSE jsonb_build_object('release',to_jsonb(release),'object',to_jsonb(object),
          'price',to_jsonb(price),'rates',rates.items,'sources',sources.items) END)
      ORDER BY price.release_id),'[]'::jsonb)
    INTO retail_dependents FROM public.retail_tou_tariff price
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(rate) ORDER BY rate.tier_code),'[]'::jsonb) AS items
      FROM public.retail_tou_rate rate WHERE rate.release_id=release.release_id) rates
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb) AS items
      FROM public.catalog_release_source source WHERE source.release_id=release.release_id) sources
    WHERE target.category_code='PRICE_AREA'
      AND (price.price_area_release_id=target_release_id OR price.price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'targetPriceAreaObjectId',mapping.target_price_area_object_id,
      'sourcePriceAreaObjectId',mapping.source_price_area_object_id,
      'targetPriceAreaCode',area.price_area_code,
      'targetDisplayName',area.display_name)
      ORDER BY mapping.target_price_area_object_id),'[]'::jsonb)
    INTO shared_tou_targets FROM public.tou_price_area_source mapping
    LEFT JOIN LATERAL (
      SELECT candidate.price_area_code,candidate.display_name
      FROM public.catalog_release target_area_release
      JOIN public.price_area candidate USING(release_id)
      WHERE target_area_release.object_id=mapping.target_price_area_object_id
        AND target_area_release.status='PUBLISHED'
      ORDER BY target_area_release.valid_from DESC,target_area_release.version DESC
      LIMIT 1
    ) area ON true
    WHERE target.category_code='PRICE_AREA'
      AND mapping.source_price_area_object_id=target.object_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'targetPriceAreaObjectId',mapping.target_price_area_object_id,
      'sourcePriceAreaObjectId',mapping.source_price_area_object_id,
      'sourcePriceAreaCode',area.price_area_code,
      'sourceDisplayName',area.display_name)
      ORDER BY mapping.source_price_area_object_id),'[]'::jsonb)
    INTO assigned_tou_sources FROM public.tou_price_area_source mapping
    LEFT JOIN LATERAL (
      SELECT candidate.price_area_code,candidate.display_name
      FROM public.catalog_release source_area_release
      JOIN public.price_area candidate USING(release_id)
      WHERE source_area_release.object_id=mapping.source_price_area_object_id
        AND source_area_release.status='PUBLISHED'
      ORDER BY source_area_release.valid_from DESC,source_area_release.version DESC
      LIMIT 1
    ) area ON true
    WHERE target.category_code='PRICE_AREA'
      AND mapping.target_price_area_object_id=target.object_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'dependentReleaseId',detail.release_id,
      'dependentPriceAreaObjectId',price.price_area_object_id,
      'baseReleaseId',detail.base_release_id)
      ORDER BY detail.release_id),'[]'::jsonb)
    INTO cross_area_refs FROM public.proxy_tariff_v22_detail detail
    JOIN public.proxy_tariff_v3 price USING(release_id)
    WHERE target.category_code='PRICE_AREA'
      AND price.price_area_object_id<>target.object_id
      AND detail.base_release_id IN (
        SELECT release_id FROM public.catalog_release WHERE object_id=target.object_id
        UNION SELECT release_id FROM public.tou_plan_v3
          WHERE price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.tou_plan_v4
          WHERE price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.proxy_tariff_v3
          WHERE price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.retail_tou_tariff
          WHERE price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('table',kind,'count',amount)
      ORDER BY kind),'[]'::jsonb) INTO blockers FROM (
    SELECT 'otherObjectReleases' AS kind,count(*) AS amount FROM public.catalog_release
      WHERE target.category_code='ADMIN_REGION'
        AND object_id=target.object_id AND release_id<>target_release_id
    UNION ALL SELECT 'childRegions',count(*) FROM public.admin_region
      WHERE target.category_code='ADMIN_REGION' AND parent_region_release_id=target_release_id
    UNION ALL SELECT 'defaultPaths',count(*) FROM public.region_default_path
      WHERE target.category_code='ADMIN_REGION' AND (source_region_release_id=target_release_id OR target_region_release_id=target_release_id)
    UNION ALL SELECT 'gridBindings',count(*) FROM public.region_grid_binding
      WHERE target.category_code='ADMIN_REGION' AND region_release_id=target_release_id
    UNION ALL SELECT 'legacyAreaBindings',count(*) FROM public.region_price_area_binding
      WHERE (target.category_code='ADMIN_REGION' AND region_release_id=target_release_id)
         OR (target.category_code='PRICE_AREA' AND price_area_release_id IN
           (SELECT release_id FROM public.catalog_release WHERE object_id=target.object_id))
    UNION ALL SELECT 'resourceBindings',count(*) FROM public.region_resource_binding
      WHERE target.category_code='ADMIN_REGION' AND region_release_id=target_release_id
    UNION ALL SELECT 'legacyTou',count(*) FROM public.tou_plan
      WHERE target.category_code='ADMIN_REGION' AND region_release_id=target_release_id
    UNION ALL SELECT 'legacyProxy',count(*) FROM public.proxy_tariff
      WHERE target.category_code='ADMIN_REGION' AND region_release_id=target_release_id
    UNION ALL SELECT 'touV2',count(*) FROM public.tou_plan_v2
      WHERE target.category_code='ADMIN_REGION' AND region_release_id=target_release_id
    UNION ALL SELECT 'proxyV2',count(*) FROM public.proxy_tariff_v2
      WHERE target.category_code='ADMIN_REGION' AND region_release_id=target_release_id
    UNION ALL SELECT 'unsupportedProxy',count(*) FROM public.proxy_tariff_v3 price
      LEFT JOIN public.proxy_tariff_v22_detail detail USING(release_id)
      WHERE target.category_code='PRICE_AREA' AND detail.release_id IS NULL
        AND (price.price_area_release_id=target_release_id OR price.price_area_object_id=target.object_id)
  ) refs WHERE amount>0;
  SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb)
    INTO sources FROM public.catalog_release_source source WHERE source.release_id=target_release_id;
  SELECT jsonb_build_object(
    'reviewRelease',coalesce((SELECT jsonb_agg(to_jsonb(member) ORDER BY member.release_id)
      FROM public.catalog_review_publication_release member
      WHERE member.release_id IN (
        SELECT release_id FROM public.catalog_release WHERE object_id=target.object_id
        UNION SELECT release_id FROM public.region_price_area_binding_v2
          WHERE (target.category_code='ADMIN_REGION' AND region_object_id=target.object_id)
             OR (target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id)
        UNION SELECT release_id FROM public.tou_plan_v3
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.tou_plan_v4
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.proxy_tariff_v3
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.retail_tou_tariff
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id)),'[]'::jsonb),
    'reviewCandidate',coalesce((SELECT jsonb_agg(to_jsonb(member) ORDER BY member.release_id)
      FROM public.catalog_review_publication_candidate member
      WHERE member.release_id IN (
        SELECT release_id FROM public.catalog_release WHERE object_id=target.object_id
        UNION SELECT release_id FROM public.region_price_area_binding_v2
          WHERE (target.category_code='ADMIN_REGION' AND region_object_id=target.object_id)
             OR (target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id)
        UNION SELECT release_id FROM public.tou_plan_v3
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.tou_plan_v4
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.proxy_tariff_v3
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.retail_tou_tariff
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id)),'[]'::jsonb))
    INTO review_refs;
  SELECT coalesce(jsonb_agg(to_jsonb(release) ORDER BY release.version),'[]'::jsonb)
    INTO other_releases FROM public.catalog_release release
    WHERE release.object_id=target.object_id AND release.release_id<>target_release_id;
  SELECT jsonb_build_object(
    'touV4Boundary',coalesce((SELECT jsonb_agg(to_jsonb(boundary) ORDER BY boundary.boundary_id)
      FROM public.tou_v4_boundary boundary
      WHERE target.category_code='PRICE_AREA' AND boundary.target_price_area_object_id=target.object_id),'[]'::jsonb),
    'touMonthlyStop',coalesce((SELECT jsonb_agg(to_jsonb(stop) ORDER BY stop.stop_id)
      FROM public.catalog_tou_monthly_stop stop
      WHERE target.category_code='PRICE_AREA' AND stop.source_price_area_object_id=target.object_id),'[]'::jsonb))
    INTO logical_refs;
  snapshot:=jsonb_build_object('target',to_jsonb(target),'dependents',dependents,
    'touDependents',tou_dependents,'touV4Dependents',tou_v4_dependents,
    'proxyDependents',proxy_dependents,
    'draftProxyDependents',draft_proxy_dependents,
    'retailDependents',retail_dependents,
    'sharedTouTargets',shared_tou_targets,
    'assignedTouSources',assigned_tou_sources,
    'blockers',blockers,'sources',sources,'reviewRefs',review_refs,
    'otherObjectReleases',other_releases,'areaReleases',area_releases,
    'areaPayloads',area_payloads,
    'logicalRefs',logical_refs,'crossAreaRefs',cross_area_refs,
    'absenceValidFrom',absence_start,
    'gapValidTo',next_start);
  RETURN jsonb_build_object('targetReleaseId',target_release_id,
    'targetObjectId',target.object_id,'categoryCode',target.category_code,
    'businessCode',target.business_code,
    'scopeType',target.scope_type,
    'ownerOemId',target.owner_oem_id,'validFrom',target.valid_from,
    'gapValidTo',next_start,'absenceValidFrom',absence_start,
    'otherObjectReleases',other_releases,
    'areaPayloads',area_payloads,
    'areaReleaseIds',coalesce((SELECT jsonb_agg(item.value->'release_id')
      FROM jsonb_array_elements(area_releases) item(value)),'[]'::jsonb),
    'dependentReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(dependents) item(value)),'[]'::jsonb),
    'dependentTouReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(tou_dependents) item(value)
      WHERE item.value->>'status'='PUBLISHED'),'[]'::jsonb),
    'dependentDraftTouReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(tou_dependents) item(value)
      WHERE item.value->>'status'<>'PUBLISHED'),'[]'::jsonb),
    'dependentTouV4ReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(tou_v4_dependents) item(value)
      WHERE item.value->>'status'='PUBLISHED'),'[]'::jsonb),
    'dependentDraftTouV4ReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(tou_v4_dependents) item(value)
      WHERE item.value->>'status'<>'PUBLISHED'),'[]'::jsonb),
    'dependentProxyReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(proxy_dependents) item(value)),'[]'::jsonb),
    'dependentDraftProxyReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(draft_proxy_dependents) item(value)),'[]'::jsonb),
    'dependentRetailReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(retail_dependents) item(value)
      WHERE item.value->>'status'='PUBLISHED'),'[]'::jsonb),
    'dependentDraftRetailReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(retail_dependents) item(value)
      WHERE item.value->>'status'<>'PUBLISHED'),'[]'::jsonb),
    'affectedTouTargetPriceAreaObjectIds',coalesce((SELECT jsonb_agg(item.value->'targetPriceAreaObjectId')
      FROM jsonb_array_elements(shared_tou_targets) item(value)),'[]'::jsonb),
    'assignedTouSourcePriceAreaObjectIds',coalesce((SELECT jsonb_agg(item.value->'sourcePriceAreaObjectId')
      FROM jsonb_array_elements(assigned_tou_sources) item(value)),'[]'::jsonb),
    'dependentBindings',dependents,'blockers',blockers,'references',review_refs,
    'dependentTouPlans',tou_dependents,'dependentTouV4Plans',tou_v4_dependents,
    'dependentProxyGroups',proxy_dependents,
    'dependentDraftProxies',draft_proxy_dependents,
    'dependentRetailTariffs',retail_dependents,
    'affectedTouTargets',shared_tou_targets,
    'assignedTouSources',assigned_tou_sources,
    'crossAreaReferences',cross_area_refs,
    'logicalReferences',logical_refs,
    'blocked',jsonb_array_length(blockers)>0
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(tou_dependents) item(value)
        WHERE item.value->>'status'='PUBLISHED' AND (
           item.value->'preview'->>'validFromAligned' IS DISTINCT FROM 'true'
           OR item.value->'preview'->>'validToAligned' IS DISTINCT FROM 'true'))
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(tou_v4_dependents) item(value)
        WHERE item.value->>'status'='PUBLISHED'
          AND (item.value->'preview'->>'blocked')::boolean IS DISTINCT FROM false)
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(proxy_dependents) item(value)
        WHERE item.value->'preview'->>'v22Only' IS DISTINCT FROM 'true'
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(item.value->'preview'->'rows') row_item(value)
             WHERE row_item.value->>'priceAreaObjectId' IS DISTINCT FROM target.object_id::text))
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(retail_dependents) item(value)
        WHERE item.value->>'status'='PUBLISHED'
          AND item.value->'preview' IS NULL),
    'fingerprint',md5(snapshot::text));
END;
$$;
ALTER FUNCTION public.catalog_geo_base_delete_preview(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_geo_base_delete_preview(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_geo_base_delete_preview(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_delete_geo_base_exact(
  target_release_id uuid,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; preview jsonb; binding jsonb; tou jsonb; tou_v4 jsonb;
  proxy jsonb;
  retail jsonb;
  proxy_preview jsonb; proxy_group_ids uuid[]; proxy_progress boolean;
  draft_proxy_ids uuid[]; draft_tou_ids uuid[]; draft_tou_v4_ids uuid[];
  draft_retail_ids uuid[];
  deletion_id uuid;
  dependent_ids uuid[]; base_release_ids uuid[]; key_name text;
  closure_ids uuid[]; draft_ids uuid[];
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT release.object_id,object.category_code,object.scope_type,object.owner_oem_id,
    coalesce(region.region_code,area.price_area_code) AS business_code
    INTO target FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    LEFT JOIN public.admin_region region USING(release_id)
    LEFT JOIN public.price_area area USING(release_id)
    WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
      AND object.category_code IN ('ADMIN_REGION','PRICE_AREA');
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(
    target.category_code,target.scope_type,target.owner_oem_id,target.business_code)::text,0));
  PERFORM object_id FROM public.catalog_object WHERE object_id=target.object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE object_id=target.object_id
    ORDER BY release_id FOR UPDATE;
  PERFORM object.object_id FROM public.catalog_object object
    JOIN public.catalog_release release USING(object_id)
    JOIN public.region_price_area_binding_v2 binding USING(release_id)
    WHERE (target.category_code='ADMIN_REGION' AND binding.region_object_id=target.object_id)
       OR (target.category_code='PRICE_AREA' AND binding.price_area_object_id=target.object_id)
    ORDER BY object.object_id FOR UPDATE OF object;
  PERFORM mapping.target_price_area_object_id
    FROM public.tou_price_area_source mapping
    WHERE mapping.source_price_area_object_id=target.object_id
       OR mapping.target_price_area_object_id=target.object_id
    ORDER BY mapping.target_price_area_object_id FOR UPDATE;
  SELECT coalesce(array_agg(id ORDER BY id),ARRAY[]::uuid[]) INTO closure_ids FROM (
    SELECT release_id AS id FROM public.catalog_release WHERE object_id=target.object_id
    UNION SELECT binding.release_id FROM public.region_price_area_binding_v2 binding
      WHERE (target.category_code='ADMIN_REGION' AND binding.region_object_id=target.object_id)
         OR (target.category_code='PRICE_AREA' AND binding.price_area_object_id=target.object_id)
    UNION SELECT plan.release_id FROM public.tou_plan_v3 plan
      WHERE target.category_code='PRICE_AREA' AND plan.price_area_object_id=target.object_id
    UNION SELECT plan.release_id FROM public.tou_plan_v4 plan
      WHERE target.category_code='PRICE_AREA' AND plan.price_area_object_id=target.object_id
    UNION SELECT price.release_id FROM public.proxy_tariff_v3 price
      WHERE target.category_code='PRICE_AREA' AND price.price_area_object_id=target.object_id
    UNION SELECT price.release_id FROM public.retail_tou_tariff price
      WHERE target.category_code='PRICE_AREA' AND price.price_area_object_id=target.object_id
  ) closure;
  PERFORM object_id FROM public.catalog_object WHERE object_id IN (
    SELECT object_id FROM public.catalog_release WHERE release_id=ANY(closure_ids))
    ORDER BY object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=ANY(closure_ids)
    ORDER BY release_id FOR UPDATE;
  SELECT coalesce(array_agg(release_id ORDER BY release_id),ARRAY[]::uuid[])
    INTO draft_ids FROM public.catalog_release
    WHERE release_id=ANY(closure_ids) AND status='DRAFT';
  PERFORM release_id FROM public.admin_region WHERE release_id=ANY(draft_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id FROM public.price_area WHERE release_id=ANY(draft_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id FROM public.region_price_area_binding_v2 WHERE release_id=ANY(draft_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id FROM public.tou_plan_v3 WHERE release_id=ANY(draft_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id,period_order FROM public.tou_period_v3 WHERE release_id=ANY(draft_ids)
    ORDER BY release_id,period_order FOR UPDATE;
  PERFORM release_id FROM public.tou_plan_v4 WHERE release_id=ANY(draft_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id,period_order FROM public.tou_period_v4 WHERE release_id=ANY(draft_ids)
    ORDER BY release_id,period_order FOR UPDATE;
  PERFORM release_id FROM public.proxy_tariff_v3 WHERE release_id=ANY(draft_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id,tier_code FROM public.proxy_tariff_rate_v3 WHERE release_id=ANY(draft_ids)
    ORDER BY release_id,tier_code FOR UPDATE;
  PERFORM release_id,component_code FROM public.proxy_tariff_component_v3 WHERE release_id=ANY(draft_ids)
    ORDER BY release_id,component_code FOR UPDATE;
  PERFORM release_id FROM public.proxy_tariff_v22_detail WHERE release_id=ANY(draft_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id FROM public.retail_tou_tariff WHERE release_id=ANY(draft_ids)
    ORDER BY release_id FOR UPDATE;
  PERFORM release_id,tier_code FROM public.retail_tou_rate WHERE release_id=ANY(draft_ids)
    ORDER BY release_id,tier_code FOR UPDATE;
  PERFORM release_id,source_id FROM public.catalog_release_source WHERE release_id=ANY(draft_ids)
    ORDER BY release_id,source_id FOR UPDATE;
  preview:=public.catalog_geo_base_delete_preview(target_release_id);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  IF (preview->>'blocked')::boolean THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_DEPENDENCIES_REQUIRE_ATOMIC_COMPOSITION';
  END IF;
  INSERT INTO public.catalog_geo_base_delete_ticket(transaction_id,release_id,object_id)
    SELECT txid_current(),release.release_id,release.object_id
    FROM public.catalog_release release
    WHERE release.object_id=target.object_id
       OR release.release_id IN (
         SELECT binding.release_id FROM public.region_price_area_binding_v2 binding
         WHERE (target.category_code='ADMIN_REGION' AND binding.region_object_id=target.object_id)
            OR (target.category_code='PRICE_AREA' AND binding.price_area_object_id=target.object_id)
         UNION SELECT plan.release_id FROM public.tou_plan_v3 plan
           WHERE target.category_code='PRICE_AREA' AND plan.price_area_object_id=target.object_id
         UNION SELECT plan.release_id FROM public.tou_plan_v4 plan
           WHERE target.category_code='PRICE_AREA' AND plan.price_area_object_id=target.object_id
         UNION SELECT price.release_id FROM public.proxy_tariff_v3 price
           WHERE target.category_code='PRICE_AREA' AND price.price_area_object_id=target.object_id
         UNION SELECT price.release_id FROM public.retail_tou_tariff price
           WHERE target.category_code='PRICE_AREA' AND price.price_area_object_id=target.object_id)
    ON CONFLICT (transaction_id,release_id) DO NOTHING;
  DELETE FROM public.catalog_review_publication_release member
    WHERE member.release_id IN (SELECT ticket.release_id
      FROM public.catalog_geo_base_delete_ticket ticket
      WHERE ticket.transaction_id=txid_current());
  DELETE FROM public.catalog_review_publication_candidate member
    WHERE member.release_id IN (SELECT ticket.release_id
      FROM public.catalog_geo_base_delete_ticket ticket
      WHERE ticket.transaction_id=txid_current());
  SELECT coalesce(array_agg((item.value #>> '{}')::uuid ORDER BY (item.value #>> '{}')::uuid),ARRAY[]::uuid[])
    INTO base_release_ids FROM jsonb_array_elements(preview->'areaReleaseIds') item(value);
  SELECT coalesce(array_agg(id ORDER BY id),ARRAY[]::uuid[]) INTO dependent_ids
    FROM unnest(closure_ids) AS item(id) WHERE id<>ALL(base_release_ids);
  FOR binding IN SELECT value FROM jsonb_array_elements(preview->'dependentBindings') LOOP
    IF binding->>'status'='PUBLISHED' THEN
      PERFORM public.catalog_delete_geo_binding_exact(
        (binding->>'releaseId')::uuid,
        public.catalog_geo_binding_delete_preview((binding->>'releaseId')::uuid)->>'fingerprint',actor_id);
    END IF;
  END LOOP;
  FOR binding IN SELECT value FROM jsonb_array_elements(preview->'dependentBindings') LOOP
    IF binding->>'status'<>'PUBLISHED' THEN
      INSERT INTO public.catalog_geo_binding_delete_ticket(transaction_id,release_id,object_id)
        SELECT txid_current(),release_id,object_id FROM public.catalog_release
        WHERE release_id=(binding->>'releaseId')::uuid;
      DELETE FROM public.region_price_area_binding_v2
        WHERE release_id=(binding->>'releaseId')::uuid;
      DELETE FROM public.catalog_release_source
        WHERE release_id=(binding->>'releaseId')::uuid;
      DELETE FROM public.catalog_release
        WHERE release_id=(binding->>'releaseId')::uuid;
      DELETE FROM public.catalog_object object WHERE object.object_id=(
        SELECT ticket.object_id FROM public.catalog_geo_binding_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current()
          AND ticket.release_id=(binding->>'releaseId')::uuid)
        AND NOT EXISTS (SELECT 1 FROM public.catalog_release release
          WHERE release.object_id=object.object_id);
      DELETE FROM public.catalog_geo_binding_delete_ticket
        WHERE transaction_id=txid_current()
          AND release_id=(binding->>'releaseId')::uuid;
    END IF;
  END LOOP;
  SELECT coalesce(array_agg((item.value->>'releaseId')::uuid ORDER BY
      (item.value->>'releaseId')::uuid),ARRAY[]::uuid[])
    INTO draft_proxy_ids FROM jsonb_array_elements(preview->'dependentDraftProxies') item(value);
  IF cardinality(draft_proxy_ids)>0 THEN
    INSERT INTO public.catalog_proxy_v22_delete_ticket(transaction_id,release_id,object_id)
      SELECT txid_current(),release.release_id,release.object_id
      FROM public.catalog_release release WHERE release.release_id=ANY(draft_proxy_ids);
    DELETE FROM public.proxy_tariff_rate_v3 WHERE release_id=ANY(draft_proxy_ids);
    DELETE FROM public.proxy_tariff_component_v3 WHERE release_id=ANY(draft_proxy_ids);
    DELETE FROM public.proxy_tariff_v22_detail WHERE release_id=ANY(draft_proxy_ids);
    DELETE FROM public.proxy_tariff_v3 WHERE release_id=ANY(draft_proxy_ids);
    DELETE FROM public.catalog_release_source WHERE release_id=ANY(draft_proxy_ids);
    DELETE FROM public.catalog_release WHERE release_id=ANY(draft_proxy_ids);
    DELETE FROM public.catalog_object object
      WHERE object.object_id IN (
        SELECT ticket.object_id FROM public.catalog_proxy_v22_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current())
        AND NOT EXISTS (SELECT 1 FROM public.catalog_release release
          WHERE release.object_id=object.object_id);
    DELETE FROM public.catalog_proxy_v22_delete_ticket
      WHERE transaction_id=txid_current();
  END IF;
  LOOP
    proxy_progress:=false;
    FOR proxy IN SELECT value FROM jsonb_array_elements(preview->'dependentProxyGroups') LOOP
      IF EXISTS (SELECT 1 FROM public.catalog_release release
        WHERE release.release_id=(proxy->>'releaseId')::uuid) THEN
        proxy_preview:=public.catalog_proxy_v22_delete_preview((proxy->>'releaseId')::uuid);
        SELECT coalesce(array_agg((item.value #>> '{}')::uuid),ARRAY[]::uuid[])
          INTO proxy_group_ids FROM jsonb_array_elements(proxy_preview->'releaseIds') item(value);
        IF NOT EXISTS (
          SELECT 1 FROM public.proxy_tariff_v22_detail child
          JOIN public.proxy_tariff_v3 child_price ON child_price.release_id=child.release_id
          WHERE child.base_release_id=ANY(proxy_group_ids)
            AND child.release_id<>ALL(proxy_group_ids)
            AND child_price.price_area_object_id=target.object_id
        ) THEN
          PERFORM public.catalog_delete_proxy_v22_exact(
            (proxy->>'releaseId')::uuid,proxy_preview->>'fingerprint',actor_id);
          proxy_progress:=true;
        END IF;
      END IF;
    END LOOP;
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.proxy_tariff_v3 price
      JOIN public.proxy_tariff_v22_detail detail USING(release_id)
      JOIN public.catalog_release release USING(release_id)
      WHERE price.price_area_object_id=target.object_id AND release.status='PUBLISHED');
    IF NOT proxy_progress THEN
      RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_DEPENDENCY_CYCLE_OR_EXTERNAL_REFERENCE';
    END IF;
  END LOOP;
  SELECT coalesce(array_agg((item.value->>'releaseId')::uuid ORDER BY
      (item.value->>'releaseId')::uuid),ARRAY[]::uuid[])
    INTO draft_retail_ids FROM jsonb_array_elements(preview->'dependentRetailTariffs') item(value)
    WHERE item.value->>'status'<>'PUBLISHED';
  IF cardinality(draft_retail_ids)>0 THEN
    INSERT INTO public.catalog_retail_tou_delete_ticket(transaction_id,release_id,object_id)
      SELECT txid_current(),release.release_id,release.object_id
      FROM public.catalog_release release WHERE release.release_id=ANY(draft_retail_ids);
    DELETE FROM public.retail_tou_rate WHERE release_id=ANY(draft_retail_ids);
    DELETE FROM public.retail_tou_tariff WHERE release_id=ANY(draft_retail_ids);
    DELETE FROM public.catalog_release_source WHERE release_id=ANY(draft_retail_ids);
    DELETE FROM public.catalog_release WHERE release_id=ANY(draft_retail_ids);
    DELETE FROM public.catalog_object object
      WHERE object.object_id IN (
        SELECT ticket.object_id FROM public.catalog_retail_tou_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current())
        AND NOT EXISTS (SELECT 1 FROM public.catalog_release release
          WHERE release.object_id=object.object_id);
    DELETE FROM public.catalog_retail_tou_delete_ticket
      WHERE transaction_id=txid_current();
  END IF;
  FOR retail IN SELECT value FROM jsonb_array_elements(preview->'dependentRetailTariffs')
    WHERE value->>'status'='PUBLISHED' LOOP
    PERFORM public.catalog_delete_retail_tou_exact(
      (retail->>'releaseId')::uuid,
      public.catalog_retail_tou_delete_preview((retail->>'releaseId')::uuid)->>'fingerprint',actor_id);
  END LOOP;
  SELECT coalesce(array_agg((item.value->>'releaseId')::uuid ORDER BY
      (item.value->>'releaseId')::uuid),ARRAY[]::uuid[])
    INTO draft_tou_v4_ids FROM jsonb_array_elements(preview->'dependentTouV4Plans') item(value)
    WHERE item.value->>'status'<>'PUBLISHED';
  IF cardinality(draft_tou_v4_ids)>0 THEN
    INSERT INTO public.catalog_tou_exact_delete_ticket(transaction_id,release_id,object_id)
      SELECT txid_current(),release.release_id,release.object_id
      FROM public.catalog_release release WHERE release.release_id=ANY(draft_tou_v4_ids);
    DELETE FROM public.tou_period_v4 WHERE release_id=ANY(draft_tou_v4_ids);
    DELETE FROM public.tou_plan_v4 WHERE release_id=ANY(draft_tou_v4_ids);
    DELETE FROM public.catalog_release_source WHERE release_id=ANY(draft_tou_v4_ids);
    DELETE FROM public.catalog_release WHERE release_id=ANY(draft_tou_v4_ids);
    DELETE FROM public.catalog_object object
      WHERE object.object_id IN (
        SELECT ticket.object_id FROM public.catalog_tou_exact_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current())
        AND NOT EXISTS (SELECT 1 FROM public.catalog_release release
          WHERE release.object_id=object.object_id);
    DELETE FROM public.catalog_tou_exact_delete_ticket
      WHERE transaction_id=txid_current();
  END IF;
  FOR tou_v4 IN SELECT value FROM jsonb_array_elements(preview->'dependentTouV4Plans')
    WHERE value->>'status'='PUBLISHED' LOOP
    PERFORM public.catalog_delete_tou_v4_current_exact(
      (tou_v4->>'releaseId')::uuid,
      public.catalog_tou_v4_current_delete_preview((tou_v4->>'releaseId')::uuid)->>'fingerprint',actor_id);
  END LOOP;
  SELECT coalesce(array_agg((item.value->>'releaseId')::uuid ORDER BY
      (item.value->>'releaseId')::uuid),ARRAY[]::uuid[])
    INTO draft_tou_ids FROM jsonb_array_elements(preview->'dependentTouPlans') item(value)
    WHERE item.value->>'status'<>'PUBLISHED';
  IF cardinality(draft_tou_ids)>0 THEN
    INSERT INTO public.catalog_tou_exact_delete_ticket(transaction_id,release_id,object_id)
      SELECT txid_current(),release.release_id,release.object_id
      FROM public.catalog_release release WHERE release.release_id=ANY(draft_tou_ids);
    DELETE FROM public.tou_period_v3 WHERE release_id=ANY(draft_tou_ids);
    DELETE FROM public.tou_plan_v3 WHERE release_id=ANY(draft_tou_ids);
    DELETE FROM public.catalog_release_source WHERE release_id=ANY(draft_tou_ids);
    DELETE FROM public.catalog_release WHERE release_id=ANY(draft_tou_ids);
    DELETE FROM public.catalog_object object
      WHERE object.object_id IN (
        SELECT ticket.object_id FROM public.catalog_tou_exact_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current())
        AND NOT EXISTS (SELECT 1 FROM public.catalog_release release
          WHERE release.object_id=object.object_id);
    DELETE FROM public.catalog_tou_exact_delete_ticket
      WHERE transaction_id=txid_current();
  END IF;
  FOR tou IN SELECT value FROM jsonb_array_elements(preview->'dependentTouPlans')
    WHERE value->>'status'='PUBLISHED' LOOP
    PERFORM public.catalog_delete_tou_current_exact(
      (tou->>'releaseId')::uuid,
      public.catalog_tou_current_delete_preview((tou->>'releaseId')::uuid)->>'fingerprint',actor_id);
  END LOOP;
  IF target.category_code='PRICE_AREA' THEN
    DELETE FROM public.tou_v4_boundary boundary
      WHERE boundary.target_price_area_object_id=target.object_id;
    DELETE FROM public.catalog_tou_monthly_stop stop
      WHERE stop.source_price_area_object_id=target.object_id;
    -- Keep other areas' explicit source UUID.  Its anchor survives while the
    -- formal source does not, so readers report MISSING without fallback.
    DELETE FROM public.tou_price_area_source mapping
      WHERE mapping.target_price_area_object_id=target.object_id;
  END IF;
  UPDATE public.catalog_release SET status='INACTIVE'
    WHERE release_id=ANY(base_release_ids) AND status='PUBLISHED';
  IF target.category_code='ADMIN_REGION' THEN
    DELETE FROM public.admin_region WHERE release_id=ANY(base_release_ids);
    key_name:='regionCode';
  ELSE
    DELETE FROM public.price_area WHERE release_id=ANY(base_release_ids);
    key_name:='priceAreaCode';
  END IF;
  DELETE FROM public.catalog_release_source WHERE release_id=ANY(base_release_ids);
  DELETE FROM public.catalog_release WHERE release_id=ANY(base_release_ids);
  DELETE FROM public.catalog_object object WHERE object.object_id=target.object_id
    AND NOT EXISTS (SELECT 1 FROM public.catalog_release release
                    WHERE release.object_id=object.object_id);
  DELETE FROM public.catalog_geo_base_delete_ticket
    WHERE transaction_id=txid_current();
  INSERT INTO public.catalog_current_absence
    (absence_id,category_code,scope_type,owner_oem_id,business_key,valid_from,
     valid_to,deleted_release_id,deleted_by)
  VALUES (gen_random_uuid(),target.category_code,target.scope_type,target.owner_oem_id,
    jsonb_build_object(key_name,target.business_code),
    (preview->>'absenceValidFrom')::timestamptz,(preview->>'gapValidTo')::timestamptz,
    target_release_id,actor_id);
  deletion_id:=gen_random_uuid();
  INSERT INTO public.catalog_geo_base_delete_audit
    (deletion_id,target_release_id,target_object_id,category_code,
     deleted_base_release_ids,dependent_release_ids,selection_fingerprint,deleted_by)
  VALUES (deletion_id,target_release_id,target.object_id,target.category_code,
    base_release_ids,dependent_ids,expected_fingerprint,actor_id);
  PERFORM public.bump_catalog_ui_generation(
    ARRAY['geo-grid','tou-plans','proxy-tariffs','retail-tou-tariffs']::text[]);
  RETURN jsonb_build_object('status','DELETED','targetReleaseId',target_release_id,
    'targetObjectId',target.object_id,'deletionId',deletion_id,
    'deletedBaseReleaseIds',to_jsonb(base_release_ids),
    'dependentReleaseIds',to_jsonb(dependent_ids));
END;
$$;
ALTER FUNCTION public.catalog_delete_geo_base_exact(uuid,text,uuid)
  OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_delete_geo_base_exact(uuid,text,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_delete_geo_base_exact(uuid,text,uuid) TO yhcpower_app;

INSERT INTO public.schema_migration(version) VALUES ('000036_geo_base_current_delete');
COMMIT;
