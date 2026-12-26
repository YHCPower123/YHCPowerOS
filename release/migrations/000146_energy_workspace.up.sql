BEGIN;
-- One row per user: their own enterprises, parks and accounting settings for energy management.
-- Equipment, network addresses and readings stay on the user's computer.
CREATE TABLE public.energy_workspace (
 user_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id) ON DELETE CASCADE,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 content jsonb NOT NULL CHECK(jsonb_typeof(content->'companies')='array' AND jsonb_typeof(content->'parks')='array'),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX energy_workspace_recent ON public.energy_workspace(updated_at DESC,user_id);
ALTER TABLE public.energy_workspace OWNER TO yhcpower_app;
REVOKE ALL ON public.energy_workspace FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON public.energy_workspace TO yhcpower_runtime;
-- The admin list shows who uses energy management and how much, not what is inside.
CREATE FUNCTION public.admin_energy_workspaces(p_search text,p_limit integer,p_offset integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 WITH matched AS (SELECT a.display_name,w.user_id,w.updated_at,jsonb_array_length(w.content->'parks') AS parks,
   (SELECT count(*) FROM jsonb_array_elements(w.content->'companies') c WHERE c->'hidden' IS DISTINCT FROM 'true'::jsonb) AS companies
  FROM public.energy_workspace w JOIN public.product_user_account a USING(user_id)
  WHERE p_search='' OR strpos(lower(a.display_name),lower(p_search))>0),
 page AS (SELECT * FROM matched ORDER BY updated_at DESC,user_id LIMIT p_limit OFFSET p_offset)
 SELECT jsonb_build_object(
  'users',(SELECT count(*) FROM matched),'companies',(SELECT coalesce(sum(companies),0) FROM matched),
  'parks',(SELECT coalesce(sum(parks),0) FROM matched),
  'items',(SELECT coalesce(jsonb_agg(jsonb_build_object('userId',user_id,'displayName',display_name,'companies',companies,
    'parks',parks,'updatedAt',updated_at) ORDER BY updated_at DESC,user_id),'[]'::jsonb) FROM page))
$$;
ALTER FUNCTION public.admin_energy_workspaces(text,integer,integer) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.admin_energy_workspaces(text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_energy_workspaces(text,integer,integer) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000146_energy_workspace');
COMMIT;
