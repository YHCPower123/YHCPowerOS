BEGIN;
-- Re-granting ordinary runtime access to physical deletion is not a safe
-- automatic rollback. An operator must explicitly approve any such change.
DO $$ BEGIN
  RAISE EXCEPTION 'CATALOG_DELETE_RUNTIME_PRIVILEGE_ROLLBACK_REQUIRES_REVIEW';
END $$;
COMMIT;
