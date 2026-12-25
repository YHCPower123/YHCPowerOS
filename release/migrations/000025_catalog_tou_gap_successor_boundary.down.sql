BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_tou_current_delete_audit) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_TOU_CURRENT_DELETE_AUDIT_EXISTS_DOWN_REFUSED';
  END IF;
END;
$$;
DROP FUNCTION public.catalog_tou_current_delete_preview(uuid);
ALTER FUNCTION public.catalog_tou_current_delete_preview_base(uuid)
  RENAME TO catalog_tou_current_delete_preview;
GRANT EXECUTE ON FUNCTION public.catalog_tou_current_delete_preview(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;
DELETE FROM public.schema_migration WHERE version='000025_catalog_tou_gap_successor_boundary';
COMMIT;
