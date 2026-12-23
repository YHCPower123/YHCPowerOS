BEGIN;

-- The ordinary API runtime role must never be able to invoke irreversible
-- deletion directly with its normal database credential. A separate local-dev
-- deletion connection, when configured, receives only explicit outer functions.
REVOKE EXECUTE ON FUNCTION public.catalog_delete_proxy_v22_exact(uuid,text,uuid)
  FROM yhcpower_runtime;
REVOKE EXECUTE ON FUNCTION public.catalog_proxy_v22_delete_preview(uuid)
  FROM yhcpower_runtime;

INSERT INTO public.schema_migration(version)
  VALUES ('000026_catalog_delete_runtime_privilege_tightening');
COMMIT;
