BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.tou_plan_v4)
     OR EXISTS (SELECT 1 FROM public.tou_v4_boundary)
     OR EXISTS (SELECT 1 FROM public.catalog_tou_v4_delete_audit) THEN
    RAISE EXCEPTION USING MESSAGE='TOU_V4_FORMAL_DATA_PRESENT';
  END IF;
END $$;
DROP FUNCTION public.catalog_delete_tou_v4_current_exact(uuid,text,uuid);
DROP TRIGGER catalog_tou_v4_delete_audit_immutable_trigger
  ON public.catalog_tou_v4_delete_audit;
DROP TABLE public.catalog_tou_v4_delete_audit;
DROP FUNCTION public.catalog_tou_v4_current_delete_preview(uuid);
DROP FUNCTION public.catalog_stop_tou_v4_monthly(uuid,text,text,uuid);
DROP FUNCTION public.catalog_tou_v4_monthly_stop_preview(uuid,text);
DROP TRIGGER catalog_tou_period_v4_payload_guard_trigger ON public.tou_period_v4;
DROP TRIGGER catalog_tou_plan_v4_payload_guard_trigger ON public.tou_plan_v4;
DROP TRIGGER catalog_tou_v4_publish_guard_trigger ON public.catalog_release;
DROP FUNCTION public.catalog_tou_v4_publish_guard();
DROP TRIGGER catalog_formal_data_revision_tou_v4_boundary ON public.tou_v4_boundary;
DROP TABLE public.tou_v4_boundary;
DROP TABLE public.tou_period_v4;
DROP TABLE public.tou_plan_v4;
REVOKE USAGE ON SEQUENCE public.catalog_tou_formal_event_order
  FROM yhcpower_catalog_delete_owner;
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
      AND release.status='INACTIVE' AND release.schema_version='3.0.0'
      AND object.category_code='TOU_PLAN'
  );
$$;
CREATE OR REPLACE FUNCTION public.catalog_review_publication_append_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION USING MESSAGE='CATALOG_REVIEW_PUBLICATION_APPEND_ONLY'; END;
$$;
CREATE OR REPLACE FUNCTION public.catalog_tou_assign_publish_order()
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
ALTER TABLE public.catalog_release DROP CONSTRAINT catalog_release_schema_version_check;
ALTER TABLE public.catalog_release ADD CONSTRAINT catalog_release_schema_version_check
  CHECK (schema_version IN ('1.0.0', '2.0.0', '3.0.0'));
DELETE FROM public.schema_migration WHERE version='000031_tou_dimensional_applicability';
COMMIT;
