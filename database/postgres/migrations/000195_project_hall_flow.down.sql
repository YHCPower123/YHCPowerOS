BEGIN;
-- Real listings and their money lines have no other copy; the invented ones go. Otherwise as before 000195.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.hall_listing WHERE project_id IS NOT NULL) THEN RAISE EXCEPTION 'HALL_RECORDS_EXIST'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.build_space_used(owner_id uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(sum(f.bytes),0)::bigint FROM public.build_file f JOIN public.build_step s USING(step_id) JOIN public.platform_project p USING(project_id)
 LEFT JOIN public.team t ON t.team_id=p.team_id WHERE f.content_gone_at IS NULL AND coalesce(t.owner_user_id,p.owner_user_id)=owner_id
$$;
CREATE OR REPLACE FUNCTION public.build_file_keep(payer uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH waiting AS (
  SELECT f.file_id,coalesce(t.owner_user_id,p.owner_user_id) AS account FROM public.build_file f JOIN public.build_step s USING(step_id)
  JOIN public.platform_project p USING(project_id) LEFT JOIN public.team t ON t.team_id=p.team_id
  WHERE f.keep_until IS NOT NULL AND f.content_gone_at IS NULL
 ), kept AS (
  SELECT account FROM (SELECT DISTINCT account FROM waiting WHERE payer IS NULL OR account=payer) accounts
  WHERE public.build_space_terms(account)->>'keepDays' IS NULL
 ) UPDATE public.build_file f SET keep_until=NULL FROM waiting JOIN kept USING(account) WHERE f.file_id=waiting.file_id AND f.content_gone_at IS NULL
$$;
DROP VIEW public.kept_file;
DROP TABLE public.hall_file,public.hall_money,public.hall_holder,public.hall_quote,public.hall_code,public.hall_access,public.hall_event,public.hall_listing,public.hall_rule;
DROP SEQUENCE public.hall_listing_number;
DROP FUNCTION public.hall_rule_kept(),public.hall_person(uuid),public.hall_sample_remove();
DELETE FROM public.admin_staff WHERE roles=ARRAY['FINANCE'];
UPDATE public.admin_staff SET roles=array_remove(roles,'FINANCE') WHERE 'FINANCE'=ANY(roles);
ALTER TABLE public.admin_staff DROP CONSTRAINT admin_staff_roles_check;
ALTER TABLE public.admin_staff ADD CONSTRAINT admin_staff_roles_check
 CHECK(cardinality(roles)>0 AND roles <@ ARRAY['DATA','RULES','PRODUCTS','CONTENT','OPERATIONS','CUSTOMERS']);
DELETE FROM public.schema_migration WHERE version='000195_project_hall_flow';
COMMIT;
