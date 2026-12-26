BEGIN;
-- REMOVED: the project ended and its files were deleted from the server. The row stays, so the project never counts or opens again.
ALTER TABLE public.cloud_temporary_version DROP CONSTRAINT cloud_temporary_version_cleanup_state_check;
ALTER TABLE public.cloud_temporary_version ADD CONSTRAINT cloud_temporary_version_cleanup_state_check
 CHECK(cleanup_state IN ('RETAINED','SANDBOX_RELEASED','REMOVED'));

-- Saves of versions whose own time is over, only where the newest save of the project is over too.
-- Projects without a time limit and projects kept long term (KEPT) are never listed.
CREATE VIEW public.cloud_temporary_ended AS
 SELECT t.version_id,t.owner_user_id,t.local_project_id,t.package_sha256
 FROM public.cloud_project_current c
 JOIN public.cloud_project_version v ON v.cloud_project_id=c.cloud_project_id
 JOIN public.cloud_temporary_version t ON t.version_id=v.cloud_project_version_id
 WHERE NOT c.available AND c.temporary_status<>'KEPT' AND c.expires_at<=now()
  AND t.status<>'KEPT' AND t.expires_at<=now() AND t.cleanup_state<>'REMOVED';

CREATE FUNCTION public.cloud_temporary_purge_due(batch integer) RETURNS TABLE(owner_user_id uuid,local_project_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT DISTINCT e.owner_user_id,e.local_project_id FROM public.cloud_temporary_ended e ORDER BY 1,2 LIMIT least(batch,1000)
$$;

-- Marks one project and names the packages that nothing else of this owner uses. The caller deletes the files before it
-- commits, so a file that cannot be deleted leaves the project listed for the next round. Same locks, in the same order, as saving.
CREATE FUNCTION public.cloud_temporary_purge(owner_id uuid,local_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE ended uuid[]; packages jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('project-visual:' || owner_id::text || ':' || local_id::text)::bigint);
 PERFORM pg_advisory_xact_lock(hashtextextended('cloud-project:' || owner_id::text,0));
 SELECT array_agg(version_id) INTO ended FROM public.cloud_temporary_ended WHERE owner_user_id=owner_id AND local_project_id=local_id;
 IF ended IS NULL THEN RETURN NULL; END IF;
 UPDATE public.cloud_temporary_version SET cleanup_state='REMOVED' WHERE version_id=ANY(ended);
 SELECT coalesce(jsonb_agg(DISTINCT t.package_sha256),'[]'::jsonb) INTO packages FROM public.cloud_temporary_version t
 WHERE t.version_id=ANY(ended) AND NOT EXISTS(
  SELECT 1 FROM public.cloud_project p JOIN public.cloud_project_version v USING(cloud_project_id)
  LEFT JOIN public.cloud_temporary_version o ON o.version_id=v.cloud_project_version_id
  WHERE p.owner_user_id=owner_id AND v.package_sha256=t.package_sha256 AND o.cleanup_state IS DISTINCT FROM 'REMOVED');
 RETURN jsonb_build_object('packages',packages);
END $$;
ALTER VIEW public.cloud_temporary_ended OWNER TO yhcpower_app;
ALTER FUNCTION public.cloud_temporary_purge_due(integer) OWNER TO yhcpower_app;
ALTER FUNCTION public.cloud_temporary_purge(uuid,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON public.cloud_temporary_ended FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cloud_temporary_purge_due(integer),public.cloud_temporary_purge(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cloud_temporary_purge_due(integer),public.cloud_temporary_purge(uuid,uuid) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000149_temporary_project_purge');
COMMIT;
