BEGIN;
-- Single accounts that see 项目大厅 while it is hidden from everybody else.
CREATE TABLE public.project_hall_grant (
 user_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id) ON DELETE CASCADE,
 until date, note text NOT NULL DEFAULT '' CHECK(length(note)<=200),
 changed_at timestamptz NOT NULL DEFAULT now(), changed_by text NOT NULL DEFAULT ''
);
ALTER TABLE public.project_hall_grant OWNER TO yhcpower_app;
REVOKE ALL ON public.project_hall_grant FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.project_hall_grant TO yhcpower_runtime;
-- The runtime role does not read the accounts themselves; this names only those that have a grant.
CREATE FUNCTION public.project_hall_grant_names() RETURNS TABLE(user_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT u.user_id,u.display_name::text FROM public.product_user_account u JOIN public.project_hall_grant g ON g.user_id=u.user_id
$$;
ALTER FUNCTION public.project_hall_grant_names() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.project_hall_grant_names() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.project_hall_grant_names() TO yhcpower_runtime;

-- Hidden for everybody until the owner opens it in 项目大厅管理.
CREATE FUNCTION pg_temp.with_hall(content jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN content->'modules' IS NOT NULL AND NOT content->'modules' ? 'project-hall'
  THEN jsonb_set(CASE WHEN content->'rules' @> '[{"key":"hidden"}]' THEN content
    ELSE jsonb_set(content,'{rules}',content->'rules' || '[{"key":"hidden","name":"大厅暂不开放","levels":{"VISITOR":"HIDE","REGISTERED":"HIDE","OEM":"HIDE","TEAM_OEM":"HIDE"}}]') END,
   '{modules,project-hall}','{"desktop":"hidden","web":"hidden"}') ELSE content END
$$;
INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content,note)
SELECT s.country_code,s.rule_key,(SELECT max(x.published_revision)+1 FROM public.calculation_rule_release x WHERE x.country_code=s.country_code AND x.rule_key=s.rule_key),
 pg_temp.with_hall(r.content),'增加项目大厅，默认不显示'
FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
WHERE s.rule_key='ACCOUNT_ACCESS' AND pg_temp.with_hall(r.content)<>r.content;
UPDATE public.calculation_rule_state s SET revision=revision+1,updated_at=now(),draft=pg_temp.with_hall(draft),
 published_revision=(SELECT max(x.published_revision) FROM public.calculation_rule_release x WHERE x.country_code=s.country_code AND x.rule_key=s.rule_key)
WHERE s.rule_key='ACCOUNT_ACCESS' AND s.published_revision IS NOT NULL;
INSERT INTO public.schema_migration(version) VALUES('000186_project_hall_access');
COMMIT;
