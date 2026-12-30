BEGIN;
-- Every list of cloud projects reads the temporary copies of one person.
CREATE INDEX cloud_temporary_owner ON public.cloud_temporary_version(owner_user_id);
INSERT INTO public.schema_migration(version) VALUES('000162_temporary_project_owner');
COMMIT;
