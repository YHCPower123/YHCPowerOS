BEGIN;
-- Reversal is permitted only before any exact GEO binding deletion audit.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_geo_binding_delete_audit) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_GEO_BINDING_DELETE_AUDIT_EXISTS_DOWN_REFUSED';
  END IF;
END;
$$;

DROP FUNCTION public.catalog_delete_geo_binding_exact(uuid,text,uuid);
DROP FUNCTION public.catalog_geo_binding_delete_preview(uuid);
DROP TRIGGER catalog_geo_binding_family_publish_guard_trigger ON public.catalog_release;
DROP FUNCTION public.catalog_geo_binding_family_publish_guard();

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
    IF parent_status IN ('PUBLISHED','INACTIVE') THEN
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

DROP FUNCTION public.catalog_geo_binding_delete_ticketed(uuid);
DROP TRIGGER catalog_geo_binding_ticket_commit_guard ON public.catalog_geo_binding_delete_ticket;
DROP FUNCTION public.catalog_geo_binding_ticket_empty_at_commit();
DROP TABLE public.catalog_geo_binding_delete_ticket;
REVOKE SELECT,DELETE ON public.region_price_area_binding_v2 FROM yhcpower_catalog_delete_owner;
DROP TABLE public.catalog_geo_binding_delete_audit;
ALTER TABLE public.catalog_proxy_v22_delete_ticket OWNER TO yhcpower_app;
ALTER TABLE public.catalog_tou_exact_delete_ticket OWNER TO yhcpower_app;
ALTER TABLE public.catalog_proxy_v22_delete_audit OWNER TO yhcpower_app;
ALTER TABLE public.catalog_tou_exact_delete_audit OWNER TO yhcpower_app;
ALTER TABLE public.catalog_tou_current_delete_audit OWNER TO yhcpower_app;
DELETE FROM public.schema_migration WHERE version='000024_catalog_geo_binding_current_delete';
COMMIT;
