BEGIN;
-- What a person holds now: the own editions, and the team edition of the owner of the team the person is in.
-- Every question "may this person use it" asks this view; who bought what stays in product_oem_entitlement.
CREATE VIEW public.product_held_edition AS
 SELECT administrator_id AS user_id,edition::text AS edition,monthly_expires_at,false AS through_team FROM public.product_oem_active_entitlement
 UNION ALL
 SELECT m.user_id,e.edition::text,e.monthly_expires_at,true FROM public.team_member m JOIN public.team t USING(team_id)
 JOIN public.product_oem_active_entitlement e ON e.administrator_id=t.owner_user_id AND e.edition='TEAM' WHERE m.role<>'OWNER';
ALTER VIEW public.product_held_edition OWNER TO yhcpower_app;
REVOKE ALL ON public.product_held_edition FROM PUBLIC,yhcpower_runtime;
GRANT SELECT ON public.product_held_edition TO yhcpower_runtime;

CREATE FUNCTION public.cloud_project_terms_of(owner_id uuid,with_team boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH rule AS (
  SELECT r.content->'tiers' AS tiers FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
  WHERE s.country_code='CN' AND s.rule_key='ACCOUNT_ACCESS'
 ), tier AS (
  SELECT 'REGISTERED' AS name UNION
  SELECT CASE edition WHEN 'TEAM' THEN 'TEAM_OEM' ELSE 'OEM' END FROM public.product_held_edition WHERE user_id=owner_id AND (with_team OR NOT through_team)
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
ALTER FUNCTION public.cloud_project_terms_of(uuid,boolean) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.cloud_project_terms_of(uuid,boolean) FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.cloud_project_terms(owner_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$ SELECT public.cloud_project_terms_of(owner_id,true) $$;
-- File space belongs to who pays: 5 GB come once with a team edition and hold what the team shares, not once per member.
CREATE OR REPLACE FUNCTION public.build_space_terms(owner_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH rule AS (
  SELECT (SELECT r.content->'buildFiles' FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
   WHERE s.country_code='CN' AND s.rule_key='ACCOUNT_ACCESS') AS terms
 ), cloud AS (SELECT public.cloud_project_terms_of(owner_id,false) AS terms), room AS (
  SELECT cloud.terms->>'tier' AS tier,cloud.terms->>'keepDays' AS days,coalesce((rule.terms->>'fileMb')::bigint,6)*1048576 AS file,
   coalesce((rule.terms->'spaceMb'->>(cloud.terms->>'tier'))::bigint,CASE cloud.terms->>'tier' WHEN 'REGISTERED' THEN 100 WHEN 'OEM' THEN 1024 ELSE 5120 END)*1048576 AS base,
   (SELECT coalesce(sum(gb),0)::bigint*1073741824 FROM public.build_space_pack WHERE owner_user_id=owner_id AND starts_at<=now() AND expires_at>now()) AS added
  FROM rule,cloud
 ) SELECT jsonb_build_object('tier',tier,'fileBytes',file,'mostBytes',base+added,'addedBytes',added,'keepDays',CASE WHEN added=0 THEN days::integer END) FROM room
$$;
-- Whoever joins a team keeps what is still in the cloud, like someone who opens an edition.
CREATE FUNCTION public.cloud_project_keep_member() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF public.cloud_project_terms(NEW.user_id)->>'keepDays' IS NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('cloud-project:' || NEW.user_id::text,0));
  UPDATE public.cloud_temporary_version SET status='KEPT' WHERE owner_user_id=NEW.user_id AND status='ACTIVE' AND expires_at>now();
 END IF;
 RETURN NULL;
END $$;
ALTER FUNCTION public.cloud_project_keep_member() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.cloud_project_keep_member() FROM PUBLIC;
CREATE TRIGGER cloud_project_keep_member AFTER INSERT ON public.team_member FOR EACH ROW EXECUTE FUNCTION public.cloud_project_keep_member();

-- The team's own 源力点. No reference to the team: when a team is closed its wallet and its lines stay in the records.
CREATE TABLE public.team_wallet (
 team_id uuid PRIMARY KEY,
 team_name text NOT NULL,
 owner_user_id uuid NOT NULL,
 points bigint NOT NULL DEFAULT 0 CHECK(points>=0),
 -- What each member may use in a calendar month; empty: no limit, 0: nothing.
 month_limit integer CHECK(month_limit>=0),
 created_at timestamptz NOT NULL DEFAULT now(),
 closed_at timestamptz
);
-- A member with a limit of their own; otherwise the default of the wallet counts. It ends with the membership.
ALTER TABLE public.team_member ADD COLUMN own_limit boolean NOT NULL DEFAULT false, ADD COLUMN month_limit integer CHECK(month_limit>=0),
 ADD CONSTRAINT team_member_limit CHECK(own_limit OR month_limit IS NULL);
CREATE TABLE public.team_ledger (
 line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 team_id uuid NOT NULL REFERENCES public.team_wallet(team_id),
 kind text NOT NULL CHECK(kind IN ('PURCHASE','ADMIN','SPEND')),
 delta integer NOT NULL CHECK(delta<>0),
 balance bigint NOT NULL CHECK(balance>=0),
 user_id uuid REFERENCES public.product_user_account(user_id),
 user_name text,
 operation text CHECK(length(operation) BETWEEN 1 AND 40),
 receipt_id uuid UNIQUE,
 order_id uuid UNIQUE REFERENCES public.product_payment_order(order_id),
 note text CHECK(length(btrim(note)) BETWEEN 1 AND 200),
 staff text,
 at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(CASE kind WHEN 'SPEND' THEN delta<0 AND user_id IS NOT NULL AND operation IS NOT NULL AND receipt_id IS NOT NULL
  WHEN 'PURCHASE' THEN delta>0 AND order_id IS NOT NULL ELSE note IS NOT NULL AND staff IS NOT NULL END)
);
CREATE INDEX team_ledger_team ON public.team_ledger(team_id,at DESC);
CREATE INDEX team_ledger_member ON public.team_ledger(team_id,user_id,at) WHERE kind='SPEND';
-- Points of a team edition that was bought before its buyer opened a team.
CREATE TABLE public.team_points_waiting (
 order_id uuid PRIMARY KEY REFERENCES public.product_payment_order(order_id),
 user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
 points integer NOT NULL CHECK(points>0),
 arrived_at timestamptz
);
CREATE INDEX team_points_waiting_user ON public.team_points_waiting(user_id) WHERE arrived_at IS NULL;
-- What is set aside while a paid request runs; the same receipt as in product_wallet_hold.
CREATE TABLE public.team_wallet_hold (
 receipt_id uuid PRIMARY KEY REFERENCES public.product_wallet_hold(receipt_id),
 team_id uuid NOT NULL REFERENCES public.team_wallet(team_id),
 user_id uuid NOT NULL,
 points integer NOT NULL CHECK(points>0),
 expires_at timestamptz NOT NULL,
 released_at timestamptz
);
CREATE INDEX team_wallet_hold_open ON public.team_wallet_hold(team_id) WHERE released_at IS NULL;
-- A request that the team pays alone sets nothing of the person's own points aside.
ALTER TABLE public.product_wallet_hold DROP CONSTRAINT product_wallet_hold_reserved_points_check,
 ADD CONSTRAINT product_wallet_hold_reserved_points_check CHECK(reserved_points>=0);
-- What comes with a new team edition for the team; 0 until it is set in the admin.
ALTER TABLE public.payment_settings ADD COLUMN team_points integer CHECK(team_points>=0);
CREATE FUNCTION public.team_wallet_open() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO public.team_wallet(team_id,team_name,owner_user_id) VALUES(NEW.team_id,NEW.name,NEW.owner_user_id)
 ON CONFLICT(team_id) DO UPDATE SET team_name=EXCLUDED.team_name;
 RETURN NULL;
END $$;
ALTER FUNCTION public.team_wallet_open() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.team_wallet_open() FROM PUBLIC;
CREATE TRIGGER team_wallet_open AFTER INSERT OR UPDATE OF name ON public.team FOR EACH ROW EXECUTE FUNCTION public.team_wallet_open();
INSERT INTO public.team_wallet(team_id,team_name,owner_user_id) SELECT team_id,name,owner_user_id FROM public.team;

-- The team's own articles. Also without a reference to the team: files are cleared from their place by the clean-up, not by a cascade.
CREATE TABLE public.team_article (
 article_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 team_id uuid NOT NULL,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 180),
 summary text NOT NULL DEFAULT '' CHECK(length(summary)<=180),
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 24000),
 shown boolean NOT NULL DEFAULT true,
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 made_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 changed_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 removed_at timestamptz
);
CREATE INDEX team_article_team ON public.team_article(team_id) WHERE removed_at IS NULL;
CREATE TABLE public.team_article_file (
 file_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 article_id uuid NOT NULL REFERENCES public.team_article(article_id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120), mime text NOT NULL CHECK(length(mime) BETWEEN 3 AND 100),
 bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 104857600), sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 place text NOT NULL CHECK(place='DISK' OR place ~ '^[a-z0-9-]{2,40}/[a-z0-9-]{3,63}$'),
 -- Files of a library stay while the article does. The time is set when the file is removed.
 keep_until timestamptz, content_gone_at timestamptz,
 account_id uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 uploaded_at timestamptz NOT NULL DEFAULT clock_timestamp(), void_at timestamptz
);
CREATE INDEX team_article_file_article ON public.team_article_file(article_id);
CREATE INDEX team_article_file_content ON public.team_article_file(place,sha256) WHERE content_gone_at IS NULL;
CREATE INDEX team_article_file_due ON public.team_article_file(keep_until) WHERE content_gone_at IS NULL AND keep_until IS NOT NULL;
CREATE INDEX team_article_file_account ON public.team_article_file(account_id) WHERE void_at IS NULL;

DO $$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['team_wallet','team_ledger','team_points_waiting','team_wallet_hold','team_article','team_article_file'] LOOP
  EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',name);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,yhcpower_runtime',name);
  EXECUTE format('GRANT SELECT,INSERT ON public.%I TO yhcpower_runtime',name);
 END LOOP;
END $$;
GRANT UPDATE(points,month_limit,closed_at) ON public.team_wallet TO yhcpower_runtime;
GRANT UPDATE(own_limit,month_limit) ON public.team_member TO yhcpower_runtime;
GRANT UPDATE(arrived_at) ON public.team_points_waiting TO yhcpower_runtime;
GRANT UPDATE(released_at) ON public.team_wallet_hold TO yhcpower_runtime;
GRANT UPDATE(title,summary,body,shown,version,changed_by,updated_at,removed_at) ON public.team_article TO yhcpower_runtime;
GRANT UPDATE(void_at,keep_until,content_gone_at) ON public.team_article_file TO yhcpower_runtime;

CREATE OR REPLACE VIEW public.kept_file AS
 SELECT place,sha256,bytes,content_gone_at FROM public.build_file UNION ALL SELECT place,sha256,bytes,content_gone_at FROM public.hall_file
 UNION ALL SELECT place,sha256,bytes,content_gone_at FROM public.team_article_file;
CREATE OR REPLACE FUNCTION public.build_space_used(owner_id uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT (SELECT coalesce(sum(f.bytes),0)::bigint FROM public.build_file f JOIN public.build_step s USING(step_id) JOIN public.platform_project p USING(project_id)
  LEFT JOIN public.team t ON t.team_id=p.team_id WHERE f.content_gone_at IS NULL AND coalesce(t.owner_user_id,p.owner_user_id)=owner_id)
 +(SELECT coalesce(sum(bytes),0)::bigint FROM public.hall_file WHERE content_gone_at IS NULL AND account_id=owner_id)
 +(SELECT coalesce(sum(bytes),0)::bigint FROM public.team_article_file WHERE void_at IS NULL AND account_id=owner_id)
$$;
INSERT INTO public.schema_migration(version) VALUES('000196_team_shared');
COMMIT;
