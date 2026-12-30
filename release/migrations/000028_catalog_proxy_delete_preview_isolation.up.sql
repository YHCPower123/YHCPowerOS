BEGIN;

-- Exact V22 preview needs read access to its private snapshot, but the
-- dedicated local-delete login must not receive general catalog table SELECT.
-- 000018 already fixes search_path and schema-qualifies every table reference.
ALTER FUNCTION public.catalog_proxy_v22_delete_preview(uuid) SECURITY DEFINER;
REVOKE ALL ON FUNCTION public.catalog_proxy_v22_delete_preview(uuid)
  FROM PUBLIC,yhcpower_runtime;

INSERT INTO public.schema_migration(version)
  VALUES ('000028_catalog_proxy_delete_preview_isolation');
COMMIT;
