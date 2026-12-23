BEGIN;
-- Deleted files do not come back; their rows return to the earlier word for a released file.
DROP FUNCTION public.cloud_temporary_purge(uuid,uuid);
DROP FUNCTION public.cloud_temporary_purge_due(integer);
DROP VIEW public.cloud_temporary_ended;
UPDATE public.cloud_temporary_version SET cleanup_state='SANDBOX_RELEASED' WHERE cleanup_state='REMOVED';
ALTER TABLE public.cloud_temporary_version DROP CONSTRAINT cloud_temporary_version_cleanup_state_check;
ALTER TABLE public.cloud_temporary_version ADD CONSTRAINT cloud_temporary_version_cleanup_state_check
 CHECK(cleanup_state IN ('RETAINED','SANDBOX_RELEASED'));
DELETE FROM public.schema_migration WHERE version='000149_temporary_project_purge';
COMMIT;
