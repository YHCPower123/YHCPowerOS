BEGIN;
DROP TRIGGER catalog_formal_identity_publish_guard_trigger ON public.catalog_release;
DROP FUNCTION public.catalog_formal_identity_publish_guard();
DELETE FROM public.schema_migration WHERE version='000021_catalog_formal_identity_guard';
COMMIT;
