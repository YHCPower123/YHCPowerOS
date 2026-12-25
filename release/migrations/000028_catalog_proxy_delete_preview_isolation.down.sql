BEGIN;
ALTER FUNCTION public.catalog_proxy_v22_delete_preview(uuid) SECURITY INVOKER;
DELETE FROM public.schema_migration
  WHERE version='000028_catalog_proxy_delete_preview_isolation';
COMMIT;
