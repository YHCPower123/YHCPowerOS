BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_tou_current_delete_audit) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_TOU_CURRENT_DELETE_AUDIT_EXISTS_DOWN_REFUSED';
  END IF;
END;
$$;
DROP FUNCTION public.catalog_delete_tou_current_exact(uuid,text,uuid);
DROP FUNCTION public.catalog_tou_current_delete_preview(uuid);
DROP TRIGGER catalog_tou_family_publish_lock_trigger ON public.catalog_release;
DROP FUNCTION public.catalog_tou_family_publish_lock();
REVOKE UPDATE ON public.tou_price_area_source FROM yhcpower_catalog_delete_owner;
REVOKE SELECT ON public.price_area FROM yhcpower_catalog_delete_owner;
DROP TABLE public.catalog_tou_current_delete_audit;
DELETE FROM public.schema_migration WHERE version='000023_catalog_tou_current_delete';
COMMIT;
