BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.retail_tou_tariff) THEN
    RAISE EXCEPTION USING MESSAGE = 'RETAIL_TOU_ROLLBACK_REQUIRES_EMPTY_TABLES';
  END IF;
  IF EXISTS (SELECT 1 FROM public.catalog_retail_tou_delete_audit) THEN
    RAISE EXCEPTION USING MESSAGE = 'RETAIL_TOU_ROLLBACK_REQUIRES_EMPTY_AUDIT';
  END IF;
END $$;
DROP FUNCTION public.catalog_delete_retail_tou_exact(uuid,text,uuid);
DROP FUNCTION public.catalog_retail_tou_delete_preview(uuid);
DROP TRIGGER catalog_retail_tou_delete_audit_immutable_trigger ON public.catalog_retail_tou_delete_audit;
DROP TABLE public.catalog_retail_tou_delete_audit;
DROP TRIGGER catalog_retail_tou_main_exact_delete_trigger ON public.retail_tou_tariff;
DROP TRIGGER catalog_retail_tou_rate_exact_delete_trigger ON public.retail_tou_rate;
DROP TRIGGER catalog_retail_tou_main_immutable_trigger ON public.retail_tou_tariff;
DROP TRIGGER catalog_retail_tou_rate_immutable_trigger ON public.retail_tou_rate;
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
DROP FUNCTION public.catalog_retail_tou_delete_ticketed(uuid);
DROP TRIGGER catalog_retail_tou_ticket_commit_trigger ON public.catalog_retail_tou_delete_ticket;
DROP FUNCTION public.catalog_retail_tou_ticket_commit_guard();
DROP TABLE public.catalog_retail_tou_delete_ticket;
DROP TRIGGER catalog_retail_tou_publish_trigger ON public.catalog_release;
DROP FUNCTION public.catalog_retail_tou_publish_guard();
DROP TRIGGER catalog_a_country_zone_publication_lock_trigger ON public.catalog_release;
DROP FUNCTION public.catalog_country_zone_publication_lock();
DROP TABLE public.retail_tou_rate;
DROP TABLE public.retail_tou_tariff;
DELETE FROM public.catalog_ui_generation WHERE catalog_type='retail-tou-tariffs';
ALTER TABLE public.catalog_ui_generation
  DROP CONSTRAINT catalog_ui_generation_catalog_type_check;
ALTER TABLE public.catalog_ui_generation
  ADD CONSTRAINT catalog_ui_generation_catalog_type_check
  CHECK (catalog_type IN ('geo-grid','tou-plans','proxy-tariffs'));
DELETE FROM public.schema_migration WHERE version = '000035_retail_tou_tariff';
COMMIT;
