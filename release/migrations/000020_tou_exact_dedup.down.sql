BEGIN;

-- A committed physical deletion cannot be rolled back into an old candidate.
-- Refuse schema rollback once this migration has deleted any formal TOU row.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_tou_exact_delete_audit) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_AUDIT_EXISTS_DOWN_REFUSED';
  END IF;
END;
$$;

DROP FUNCTION public.catalog_dedup_tou_exact(uuid,uuid,text,uuid);
DROP FUNCTION public.catalog_tou_duplicate_preview(uuid,uuid);
DROP TRIGGER catalog_tou_exact_delete_audit_immutable_trigger
  ON public.catalog_tou_exact_delete_audit;
DROP TABLE public.catalog_tou_exact_delete_audit;
DROP TRIGGER catalog_tou_plan_v3_payload_guard_trigger ON public.tou_plan_v3;
DROP TRIGGER catalog_tou_period_v3_payload_guard_trigger ON public.tou_period_v3;
DROP FUNCTION public.catalog_tou_v3_payload_guard();

-- Restore the 000018 proxy-only exact-delete guard verbatim.
CREATE OR REPLACE FUNCTION public.catalog_proxy_v22_exact_delete_guard()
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

DROP FUNCTION public.catalog_tou_exact_delete_ticketed(uuid);
DROP TRIGGER catalog_tou_ticket_commit_guard ON public.catalog_tou_exact_delete_ticket;
DROP FUNCTION public.catalog_tou_ticket_empty_at_commit();
DROP TABLE public.catalog_tou_exact_delete_ticket;
REVOKE SELECT,DELETE ON public.tou_plan_v3,public.tou_period_v3
  FROM yhcpower_catalog_delete_owner;
REVOKE SELECT ON public.tou_price_area_source FROM yhcpower_catalog_delete_owner;

DELETE FROM public.schema_migration WHERE version='000020_tou_exact_dedup';
COMMIT;
