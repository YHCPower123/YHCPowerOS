BEGIN;
-- Teams of the team edition. The account that bought the team edition opens one team and invites its people;
-- while they are in the team they use what the team edition gives. A person is in one team at most.
-- A team is also the agency (机构) of the project hall and one party of 结算中心 later on.
CREATE TABLE public.team (
 team_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 2 AND 40),
 owner_user_id uuid NOT NULL UNIQUE REFERENCES public.product_user_account(user_id),
 -- 20 people come with the edition; every step adds 10. Set in the admin.
 extra_steps integer NOT NULL DEFAULT 0 CHECK(extra_steps BETWEEN 0 AND 100),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.team_member (
 user_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id),
 team_id uuid NOT NULL REFERENCES public.team(team_id) ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('OWNER','ADMIN','MEMBER')),
 joined_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX team_member_team ON public.team_member(team_id);
CREATE UNIQUE INDEX team_member_owner ON public.team_member(team_id) WHERE role='OWNER';
-- An invitation is a code that several people may use until it ends or is taken back. Only its fingerprint is kept.
CREATE TABLE public.team_invite (
 invite_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 team_id uuid NOT NULL REFERENCES public.team(team_id) ON DELETE CASCADE,
 code_sha256 text NOT NULL UNIQUE CHECK(code_sha256 ~ '^[0-9a-f]{64}$'),
 made_by uuid NOT NULL REFERENCES public.product_user_account(user_id),
 made_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 used integer NOT NULL DEFAULT 0 CHECK(used>=0)
);
CREATE INDEX team_invite_team ON public.team_invite(team_id);
-- A project of the platform may belong to a team: then every member sees it.
ALTER TABLE public.platform_project ADD COLUMN team_id uuid REFERENCES public.team(team_id) ON DELETE SET NULL;
CREATE INDEX platform_project_team ON public.platform_project(team_id) WHERE team_id IS NOT NULL;
-- The names of the people who are in a team, and of nobody else.
CREATE VIEW public.team_person AS SELECT a.user_id,a.display_name FROM public.product_user_account a WHERE EXISTS(SELECT 1 FROM public.team_member m WHERE m.user_id=a.user_id);
ALTER VIEW public.team_person OWNER TO yhcpower_app;
REVOKE ALL ON public.team_person FROM PUBLIC;
GRANT SELECT ON public.team_person TO yhcpower_runtime;
ALTER TABLE public.team OWNER TO yhcpower_app;
ALTER TABLE public.team_member OWNER TO yhcpower_app;
ALTER TABLE public.team_invite OWNER TO yhcpower_app;
REVOKE ALL ON public.team,public.team_member,public.team_invite FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT,DELETE ON public.team,public.team_member,public.team_invite TO yhcpower_runtime;
GRANT UPDATE(name,extra_steps,updated_at) ON public.team TO yhcpower_runtime;
GRANT UPDATE(role) ON public.team_member TO yhcpower_runtime;
GRANT UPDATE(used) ON public.team_invite TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000190_teams');
COMMIT;
