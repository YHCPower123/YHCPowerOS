BEGIN;
DROP FUNCTION public.catalog_replace_superseded_release(uuid,uuid);
REVOKE EXECUTE ON FUNCTION public.catalog_tou_monthly_assert_unique(uuid,text,text) FROM yhcpower_runtime;
DELETE FROM public.schema_migration WHERE version='000160_catalog_replace_superseded';
COMMIT;
