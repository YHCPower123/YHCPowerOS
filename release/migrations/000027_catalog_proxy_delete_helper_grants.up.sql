BEGIN;

-- Migration 000018 predates the separated local-delete account. Its trigger
-- helpers retained PostgreSQL's default PUBLIC EXECUTE privilege. They are
-- internal to the exact-delete implementation, not callable API surfaces.
REVOKE EXECUTE ON FUNCTION public.catalog_proxy_v22_delete_ticketed(uuid)
  FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.catalog_proxy_v22_exact_delete_guard()
  FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.catalog_proxy_v22_ticket_empty_at_commit()
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_proxy_v22_delete_ticketed(uuid)
  TO yhcpower_catalog_delete_owner;
GRANT EXECUTE ON FUNCTION public.catalog_proxy_v22_exact_delete_guard()
  TO yhcpower_catalog_delete_owner;
GRANT EXECUTE ON FUNCTION public.catalog_proxy_v22_ticket_empty_at_commit()
  TO yhcpower_catalog_delete_owner;

INSERT INTO public.schema_migration(version)
  VALUES ('000027_catalog_proxy_delete_helper_grants');
COMMIT;
