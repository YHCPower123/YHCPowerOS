BEGIN;
-- Points of a team and its articles have no other copy, so this stops while there are any. Otherwise as before 000196.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.team_ledger) OR EXISTS(SELECT 1 FROM public.team_points_waiting) OR EXISTS(SELECT 1 FROM public.team_article) THEN RAISE EXCEPTION 'TEAM_RECORDS_EXIST'; END IF;
END $$;
CREATE OR REPLACE VIEW public.kept_file AS
 SELECT place,sha256,bytes,content_gone_at FROM public.build_file UNION ALL SELECT place,sha256,bytes,content_gone_at FROM public.hall_file;
CREATE OR REPLACE FUNCTION public.build_space_used(owner_id uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT (SELECT coalesce(sum(f.bytes),0)::bigint FROM public.build_file f JOIN public.build_step s USING(step_id) JOIN public.platform_project p USING(project_id)
  LEFT JOIN public.team t ON t.team_id=p.team_id WHERE f.content_gone_at IS NULL AND coalesce(t.owner_user_id,p.owner_user_id)=owner_id)
 +(SELECT coalesce(sum(bytes),0)::bigint FROM public.hall_file WHERE content_gone_at IS NULL AND account_id=owner_id)
$$;
CREATE OR REPLACE FUNCTION public.cloud_project_terms(owner_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH rule AS (
  SELECT r.content->'tiers' AS tiers FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
  WHERE s.country_code='CN' AND s.rule_key='ACCOUNT_ACCESS'
 ), tier AS (
  SELECT 'REGISTERED' AS name UNION
  SELECT CASE edition WHEN 'TEAM' THEN 'TEAM_OEM' ELSE 'OEM' END FROM public.product_oem_active_entitlement WHERE administrator_id=owner_id
 ), terms AS (
  SELECT tier.name,coalesce((rule.tiers->tier.name->>'projects')::integer,CASE tier.name WHEN 'REGISTERED' THEN 10 WHEN 'OEM' THEN 100 ELSE 300 END) AS projects,
   CASE WHEN rule.tiers IS NULL THEN CASE tier.name WHEN 'REGISTERED' THEN 15 END ELSE (rule.tiers->tier.name->>'keepDays')::integer END AS keep_days
  FROM tier LEFT JOIN rule ON true
 ), added AS (
  SELECT coalesce(sum(projects),0) AS projects FROM public.cloud_project_pack WHERE owner_user_id=owner_id AND starts_at<=now() AND expires_at>now()
 ) SELECT jsonb_build_object(
  'tier',(SELECT name FROM terms ORDER BY CASE name WHEN 'TEAM_OEM' THEN 0 WHEN 'OEM' THEN 1 ELSE 2 END LIMIT 1),
  'limit',coalesce((SELECT project_limit FROM public.cloud_project_quota WHERE owner_user_id=owner_id),(SELECT max(projects) FROM terms))+(SELECT projects FROM added),
  'added',(SELECT projects FROM added),
  'keepDays',(SELECT CASE WHEN bool_or(keep_days IS NULL) THEN NULL ELSE max(keep_days) END FROM terms))
$$;
CREATE OR REPLACE FUNCTION public.build_space_terms(owner_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH rule AS (
  SELECT (SELECT r.content->'buildFiles' FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
   WHERE s.country_code='CN' AND s.rule_key='ACCOUNT_ACCESS') AS terms
 ), cloud AS (SELECT public.cloud_project_terms(owner_id) AS terms), room AS (
  SELECT cloud.terms->>'tier' AS tier,cloud.terms->>'keepDays' AS days,coalesce((rule.terms->>'fileMb')::bigint,6)*1048576 AS file,
   coalesce((rule.terms->'spaceMb'->>(cloud.terms->>'tier'))::bigint,CASE cloud.terms->>'tier' WHEN 'REGISTERED' THEN 100 WHEN 'OEM' THEN 1024 ELSE 5120 END)*1048576 AS base,
   (SELECT coalesce(sum(gb),0)::bigint*1073741824 FROM public.build_space_pack WHERE owner_user_id=owner_id AND starts_at<=now() AND expires_at>now()) AS added
  FROM rule,cloud
 ) SELECT jsonb_build_object('tier',tier,'fileBytes',file,'mostBytes',base+added,'addedBytes',added,'keepDays',CASE WHEN added=0 THEN days::integer END) FROM room
$$;
DROP TRIGGER cloud_project_keep_member ON public.team_member;
DROP TRIGGER team_wallet_open ON public.team;
DROP FUNCTION public.cloud_project_keep_member(),public.team_wallet_open(),public.cloud_project_terms_of(uuid,boolean);
DROP VIEW public.product_held_edition;
DROP TABLE public.team_article_file,public.team_article,public.team_wallet_hold,public.team_points_waiting,public.team_ledger,public.team_wallet;
ALTER TABLE public.team_member DROP COLUMN own_limit,DROP COLUMN month_limit;
ALTER TABLE public.payment_settings DROP COLUMN team_points;
-- Finished requests that a team paid alone stay as they are.
ALTER TABLE public.product_wallet_hold DROP CONSTRAINT product_wallet_hold_reserved_points_check,
 ADD CONSTRAINT product_wallet_hold_reserved_points_check CHECK(reserved_points>0) NOT VALID;
DELETE FROM public.schema_migration WHERE version='000196_team_shared';
COMMIT;
