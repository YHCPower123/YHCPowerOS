BEGIN;

-- The binding is an effective-time relation. Its business identity is the
-- covered administrative region and coverage type, not the catalog object.
GRANT SELECT,DELETE ON public.region_price_area_binding_v2 TO yhcpower_catalog_delete_owner;

CREATE TABLE public.catalog_geo_binding_delete_ticket (
  transaction_id bigint NOT NULL,
  release_id uuid NOT NULL,
  object_id uuid NOT NULL,
  PRIMARY KEY (transaction_id,release_id)
);
ALTER TABLE public.catalog_geo_binding_delete_ticket OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON public.catalog_geo_binding_delete_ticket FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT,DELETE ON public.catalog_geo_binding_delete_ticket TO yhcpower_catalog_delete_owner;
GRANT SELECT ON public.catalog_geo_binding_delete_ticket TO yhcpower_app;

-- Earlier exact-delete migrations created protected ticket/audit tables under
-- the API role. Transfer ownership so that role cannot mint tickets or disable
-- audit guards. Their SECURITY DEFINER guards only need read access to tickets.
ALTER TABLE public.catalog_proxy_v22_delete_ticket OWNER TO yhcpower_catalog_delete_owner;
ALTER TABLE public.catalog_tou_exact_delete_ticket OWNER TO yhcpower_catalog_delete_owner;
ALTER TABLE public.catalog_proxy_v22_delete_audit OWNER TO yhcpower_catalog_delete_owner;
ALTER TABLE public.catalog_tou_exact_delete_audit OWNER TO yhcpower_catalog_delete_owner;
ALTER TABLE public.catalog_tou_current_delete_audit OWNER TO yhcpower_catalog_delete_owner;
GRANT SELECT ON public.catalog_proxy_v22_delete_ticket,
  public.catalog_tou_exact_delete_ticket TO yhcpower_app;

CREATE FUNCTION public.catalog_geo_binding_ticket_empty_at_commit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_geo_binding_delete_ticket
             WHERE transaction_id=NEW.transaction_id) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TICKET_NOT_CLEARED';
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.catalog_geo_binding_ticket_empty_at_commit() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_geo_binding_ticket_empty_at_commit() FROM PUBLIC,yhcpower_runtime;
CREATE CONSTRAINT TRIGGER catalog_geo_binding_ticket_commit_guard
  AFTER INSERT ON public.catalog_geo_binding_delete_ticket
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION public.catalog_geo_binding_ticket_empty_at_commit();

CREATE FUNCTION public.catalog_geo_binding_delete_ticketed(target_release_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.catalog_geo_binding_delete_ticket ticket
    JOIN public.catalog_release release ON release.release_id=ticket.release_id
    JOIN public.catalog_object object ON object.object_id=release.object_id
    WHERE ticket.transaction_id=txid_current()
      AND ticket.release_id=target_release_id AND ticket.object_id=release.object_id
      AND release.status='INACTIVE' AND release.schema_version='2.0.0'
      AND object.category_code='REGION_PRICE_AREA_BINDING'
  );
$$;
ALTER FUNCTION public.catalog_geo_binding_delete_ticketed(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_geo_binding_delete_ticketed(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_geo_binding_delete_ticketed(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

-- Preserve the existing proxy and TOU exact-delete exceptions.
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
    ) AND NOT EXISTS (SELECT 1 FROM public.catalog_release WHERE object_id=OLD.object_id)
    THEN RETURN OLD; END IF;
    RAISE EXCEPTION USING MESSAGE='CATALOG_OBJECT_IMMUTABLE';
  END IF;
  SELECT status INTO current_status FROM public.catalog_release WHERE release_id=OLD.release_id;
  IF current_status='DRAFT' THEN RETURN OLD; END IF;
  IF public.catalog_proxy_v22_delete_ticketed(OLD.release_id)
    OR public.catalog_tou_exact_delete_ticketed(OLD.release_id)
    OR public.catalog_geo_binding_delete_ticketed(OLD.release_id) THEN RETURN OLD; END IF;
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
      AND NOT (TG_TABLE_NAME='region_price_area_binding_v2'
               AND public.catalog_geo_binding_delete_ticketed(OLD.release_id)) THEN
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

-- Publication and deletion share one business-key lock. A same-effective-point
-- second publication is a conflict even if it has another object UUID.
CREATE FUNCTION public.catalog_geo_binding_family_publish_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE category text; release_scope text; release_owner uuid;
  region_id uuid; coverage text;
BEGIN
  IF NOT ((OLD.status='DRAFT' AND NEW.status='PUBLISHED')
       OR (OLD.status='PUBLISHED' AND NEW.status='INACTIVE')) THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id INTO category,release_scope,release_owner
    FROM public.catalog_object WHERE object_id=NEW.object_id;
  IF category<>'REGION_PRICE_AREA_BINDING' OR NEW.schema_version<>'2.0.0' THEN RETURN NEW; END IF;
  IF OLD.status='PUBLISHED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.catalog_geo_binding_delete_ticket ticket
                   WHERE ticket.transaction_id=txid_current()
                     AND ticket.release_id=OLD.release_id AND ticket.object_id=OLD.object_id) THEN
      RAISE EXCEPTION USING MESSAGE='GEO_CURRENT_EXACT_DELETE_REQUIRED';
    END IF;
    RETURN NEW;
  END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_PUBLICATION_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT region_object_id,coverage_type INTO region_id,coverage
    FROM public.region_price_area_binding_v2 WHERE release_id=NEW.release_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array('GEO_BINDING_FAMILY',release_scope,release_owner,region_id,coverage)::text,0));
  IF EXISTS (
    SELECT 1 FROM public.region_price_area_binding_v2 prior_binding
    JOIN public.catalog_release prior USING(release_id)
    JOIN public.catalog_object prior_object ON prior_object.object_id=prior.object_id
    WHERE prior.release_id<>NEW.release_id AND prior.status='PUBLISHED'
      AND prior.valid_from=NEW.valid_from AND prior.schema_version='2.0.0'
      AND prior_object.category_code='REGION_PRICE_AREA_BINDING'
      AND prior_object.scope_type=release_scope
      AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
      AND prior_binding.region_object_id=region_id
      AND prior_binding.coverage_type=coverage
  ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT',ERRCODE='23505'; END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_geo_binding_family_publish_guard() OWNER TO yhcpower_app;
CREATE TRIGGER catalog_geo_binding_family_publish_guard_trigger
  BEFORE UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_geo_binding_family_publish_guard();

CREATE TABLE public.catalog_geo_binding_delete_audit (
  deletion_id uuid PRIMARY KEY,
  target_release_id uuid NOT NULL,
  target_object_id uuid NOT NULL,
  region_object_id uuid NOT NULL,
  coverage_type text NOT NULL,
  selection_fingerprint text NOT NULL,
  deleted_by uuid NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
ALTER TABLE public.catalog_geo_binding_delete_audit OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON public.catalog_geo_binding_delete_audit FROM PUBLIC,yhcpower_runtime;
GRANT INSERT ON public.catalog_geo_binding_delete_audit TO yhcpower_catalog_delete_owner;
CREATE TRIGGER catalog_geo_binding_delete_audit_immutable_trigger
  BEFORE UPDATE OR DELETE ON public.catalog_geo_binding_delete_audit
  FOR EACH ROW EXECUTE FUNCTION public.catalog_object_immutable();

CREATE FUNCTION public.catalog_geo_binding_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; next_start timestamptz; gap_end timestamptz;
  sources jsonb; other_releases jsonb; refs jsonb; snapshot jsonb;
BEGIN
  SELECT release.*,object.scope_type,object.owner_oem_id,
    binding.region_object_id,binding.price_area_object_id,binding.coverage_type,binding.is_default
    INTO target FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    JOIN public.region_price_area_binding_v2 binding USING(release_id)
    WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
      AND release.schema_version='2.0.0' AND object.category_code='REGION_PRICE_AREA_BINDING';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT min(release.valid_from) INTO next_start
    FROM public.region_price_area_binding_v2 binding
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    WHERE release.release_id<>target_release_id AND release.status='PUBLISHED'
      AND release.schema_version='2.0.0' AND release.valid_from>target.valid_from
      AND object.category_code='REGION_PRICE_AREA_BINDING'
      AND object.scope_type=target.scope_type
      AND object.owner_oem_id IS NOT DISTINCT FROM target.owner_oem_id
      AND binding.region_object_id=target.region_object_id
      AND binding.coverage_type=target.coverage_type;
  -- The deleted release may have expired before its next successor. Without
  -- an open gap through that successor, an older release would reappear.
  gap_end:=next_start;
  SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb)
    INTO sources FROM public.catalog_release_source source WHERE source.release_id=target_release_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',release.release_id,
      'status',release.status,'validFrom',release.valid_from) ORDER BY release.valid_from,release.release_id),'[]'::jsonb)
    INTO other_releases FROM public.catalog_release release
    WHERE release.object_id=target.object_id AND release.release_id<>target_release_id;
  refs:=jsonb_build_object(
    'reviewRelease',(SELECT count(*) FROM public.catalog_review_publication_release WHERE release_id=target_release_id),
    'reviewCandidate',(SELECT count(*) FROM public.catalog_review_publication_candidate WHERE release_id=target_release_id),
    'v22Base',(SELECT count(*) FROM public.proxy_tariff_v22_detail WHERE base_release_id=target_release_id));
  snapshot:=jsonb_build_object('target',to_jsonb(target),'sources',sources,
    'otherReleases',other_releases,'references',refs,'nextFormalValidFrom',next_start,'gapValidTo',gap_end);
  RETURN jsonb_build_object('targetReleaseId',target_release_id,'targetObjectId',target.object_id,
    'scopeType',target.scope_type,'ownerOemId',target.owner_oem_id,
    'regionObjectId',target.region_object_id,'coverageType',target.coverage_type,
    'priceAreaObjectId',target.price_area_object_id,'validFrom',target.valid_from,
    'validTo',target.valid_to,'gapValidTo',gap_end,'nextFormalValidFrom',next_start,
    'otherObjectReleases',other_releases,'references',refs,
    'blocked',refs<>'{"reviewRelease":0,"reviewCandidate":0,"v22Base":0}'::jsonb,
    'fingerprint',md5(snapshot::text));
END;
$$;
ALTER FUNCTION public.catalog_geo_binding_delete_preview(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_geo_binding_delete_preview(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_geo_binding_delete_preview(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_delete_geo_binding_exact(
  target_release_id uuid,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; preview jsonb; deletion_id uuid; gap_end timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT release.object_id,release.valid_from,object.scope_type,object.owner_oem_id,
    binding.region_object_id,binding.coverage_type INTO target
    FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    JOIN public.region_price_area_binding_v2 binding USING(release_id)
    WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
      AND release.schema_version='2.0.0' AND object.category_code='REGION_PRICE_AREA_BINDING';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    jsonb_build_array('GEO_BINDING_FAMILY',target.scope_type,target.owner_oem_id,
      target.region_object_id,target.coverage_type)::text,0));
  PERFORM object_id FROM public.catalog_object WHERE object_id=target.object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=target_release_id FOR UPDATE;
  PERFORM release_id,source_id FROM public.catalog_release_source
    WHERE release_id=target_release_id ORDER BY source_id FOR UPDATE;
  preview:=public.catalog_geo_binding_delete_preview(target_release_id);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  IF (preview->>'blocked')::boolean THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_DEPENDENCIES_REQUIRE_ATOMIC_COMPOSITION';
  END IF;
  gap_end:=(preview->>'gapValidTo')::timestamptz;
  INSERT INTO public.catalog_geo_binding_delete_ticket(transaction_id,release_id,object_id)
    VALUES (pg_catalog.txid_current(),target_release_id,target.object_id);
  UPDATE public.catalog_release SET status='INACTIVE'
    WHERE release_id=target_release_id AND status='PUBLISHED';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.region_price_area_binding_v2 WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release_source WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release WHERE release_id=target_release_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.catalog_object object WHERE object.object_id=target.object_id
    AND NOT EXISTS (SELECT 1 FROM public.catalog_release release WHERE release.object_id=object.object_id);
  DELETE FROM public.catalog_geo_binding_delete_ticket
    WHERE transaction_id=pg_catalog.txid_current() AND release_id=target_release_id;
  deletion_id:=pg_catalog.gen_random_uuid();
  INSERT INTO public.catalog_current_absence
    (absence_id,category_code,scope_type,owner_oem_id,business_key,valid_from,
     valid_to,deleted_release_id,deleted_by)
    VALUES (pg_catalog.gen_random_uuid(),'REGION_PRICE_AREA_BINDING',target.scope_type,
      target.owner_oem_id,jsonb_build_object('regionObjectId',target.region_object_id,
        'coverageType',target.coverage_type),target.valid_from,gap_end,target_release_id,actor_id);
  INSERT INTO public.catalog_geo_binding_delete_audit
    (deletion_id,target_release_id,target_object_id,region_object_id,coverage_type,
     selection_fingerprint,deleted_by)
    VALUES (deletion_id,target_release_id,target.object_id,target.region_object_id,
      target.coverage_type,expected_fingerprint,actor_id);
  PERFORM * FROM public.bump_catalog_ui_generation(ARRAY['geo-grid','tou-plans','proxy-tariffs']::text[]);
  RETURN jsonb_build_object('status','DELETED','targetReleaseId',target_release_id,
    'targetObjectId',target.object_id,'deletionId',deletion_id);
END;
$$;
ALTER FUNCTION public.catalog_delete_geo_binding_exact(uuid,text,uuid)
  OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_delete_geo_binding_exact(uuid,text,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_delete_geo_binding_exact(uuid,text,uuid) TO yhcpower_app;

INSERT INTO public.schema_migration(version) VALUES ('000024_catalog_geo_binding_current_delete');
COMMIT;
