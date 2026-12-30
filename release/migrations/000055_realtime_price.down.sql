BEGIN;
-- Never discard a draft, published node or any imported original by rollback.
-- An operator must retain the forward schema while these assets exist.
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.catalog_object WHERE category_code='REALTIME_TARIFF')
    OR EXISTS(SELECT 1 FROM public.realtime_price_month)
    OR EXISTS(SELECT 1 FROM public.catalog_spot_delete_ticket) THEN
    RAISE EXCEPTION USING MESSAGE='SPOT_ROLLBACK_REQUIRES_EMPTY_OWNED_DATA';
  END IF;
END $$;
DROP TRIGGER catalog_spot_publish_guard_trigger ON public.catalog_release;
DROP FUNCTION public.catalog_spot_publish_guard();
DROP TRIGGER realtime_price_immutable_trigger ON public.realtime_price_month;
DROP TRIGGER realtime_price_exact_delete_trigger ON public.realtime_price_month;
DROP FUNCTION public.catalog_delete_spot_exact(uuid,text,uuid);
DROP FUNCTION public.catalog_spot_delete_preview(uuid);
-- Remove precisely the forward category extension, retaining all other
-- current guards and privileges. Fail closed if the function has changed.
DO $rollback$
DECLARE definition text; object_clause text := $clause$
      OR (OLD.category_code='REALTIME_TARIFF' AND EXISTS(SELECT 1 FROM public.catalog_spot_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id))$clause$;
release_clause text := E'\n    OR public.catalog_spot_delete_ticketed(OLD.release_id)';
BEGIN
  definition:=pg_get_functiondef('public.catalog_proxy_v22_exact_delete_guard()'::regprocedure);
  IF position(object_clause in definition)=0 OR position(release_clause in definition)=0 THEN
    RAISE EXCEPTION USING MESSAGE='SPOT_ROLLBACK_GUARD_CHANGED';
  END IF;
  EXECUTE replace(replace(definition,object_clause,''),release_clause,'');
  definition:=pg_get_functiondef('public.bump_catalog_ui_generation(text[])'::regprocedure);
  IF position(' WHEN ''realtime-tariffs'' THEN 5' in definition)=0 THEN
    RAISE EXCEPTION USING MESSAGE='SPOT_ROLLBACK_GENERATION_CHANGED';
  END IF;
  EXECUTE replace(definition,' WHEN ''realtime-tariffs'' THEN 5','');
END;
$rollback$;
DROP FUNCTION public.catalog_spot_delete_ticketed(uuid);
DROP TABLE public.catalog_spot_delete_ticket;
DROP FUNCTION public.catalog_spot_ticket_commit_guard();
DROP TABLE public.realtime_price_month;
DELETE FROM public.catalog_ui_generation WHERE catalog_type='realtime-tariffs';
ALTER TABLE public.catalog_ui_generation DROP CONSTRAINT catalog_ui_generation_catalog_type_check;
ALTER TABLE public.catalog_ui_generation ADD CONSTRAINT catalog_ui_generation_catalog_type_check
  CHECK(catalog_type IN ('geo-grid','tou-plans','proxy-tariffs','retail-tou-tariffs'));
DELETE FROM public.schema_migration WHERE version='000055_realtime_price';
COMMIT;
