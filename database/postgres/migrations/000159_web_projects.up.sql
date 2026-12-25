BEGIN;
-- Signed-in users create, edit and calculate projects in the browser, and may remove a project of theirs from the cloud.

-- A removed project ends now, like one whose time is over: it no longer counts, opens or shows, and the clean-up of
-- migration 000149 may delete its files. A project that the user's computer holds can be uploaded again.
CREATE FUNCTION public.cloud_project_remove(owner_id uuid,local_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE project uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('cloud-project:' || owner_id::text,0));
 SELECT cloud_project_id INTO project FROM public.cloud_project_current WHERE owner_user_id=owner_id AND local_project_id=local_id AND available;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.cloud_temporary_version t SET status='EXPIRED',expires_at=greatest(least(t.expires_at,now()),t.created_at+interval '1 millisecond')
 FROM public.cloud_project_version v WHERE v.cloud_project_id=project AND t.version_id=v.cloud_project_version_id AND t.status IN ('ACTIVE','KEPT');
 INSERT INTO public.cloud_temporary_version(version_id,owner_user_id,local_project_id,package_sha256,created_at,expires_at,status)
 SELECT v.cloud_project_version_id,owner_id,local_id,v.package_sha256,v.saved_at,greatest(now(),v.saved_at+interval '1 millisecond'),'EXPIRED'
 FROM public.cloud_project_version v WHERE v.cloud_project_id=project
  AND NOT EXISTS(SELECT 1 FROM public.cloud_temporary_version t WHERE t.version_id=v.cloud_project_version_id);
 RETURN true;
END $$;
ALTER FUNCTION public.cloud_project_remove(uuid,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.cloud_project_remove(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cloud_project_remove(uuid,uuid) TO yhcpower_runtime;

-- 项目测算 was display only on the web. A choice that somebody already changed stays.
CREATE FUNCTION pg_temp.with_web_projects(content jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN content#>>'{modules,project,web}'='display' AND content->'rules' @> '[{"key":"signed-in"}]'::jsonb
  THEN jsonb_set(content,'{modules,project,web}','"signed-in"') ELSE content END
$$;
INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content,note)
SELECT s.country_code,s.rule_key,(SELECT max(x.published_revision)+1 FROM public.calculation_rule_release x WHERE x.country_code=s.country_code AND x.rule_key=s.rule_key),
 pg_temp.with_web_projects(r.content),'网页端登录后可以新建和测算项目'
FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
WHERE s.rule_key='ACCOUNT_ACCESS' AND pg_temp.with_web_projects(r.content)<>r.content;
UPDATE public.calculation_rule_state s SET revision=revision+1,updated_at=now(),draft=pg_temp.with_web_projects(draft),
 published_revision=(SELECT max(x.published_revision) FROM public.calculation_rule_release x WHERE x.country_code=s.country_code AND x.rule_key=s.rule_key)
WHERE s.rule_key='ACCOUNT_ACCESS' AND s.published_revision IS NOT NULL;
INSERT INTO public.schema_migration(version) VALUES('000159_web_projects');
COMMIT;
