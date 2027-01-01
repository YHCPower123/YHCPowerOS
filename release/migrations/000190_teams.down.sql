BEGIN;
DROP INDEX public.platform_project_team;
ALTER TABLE public.platform_project DROP COLUMN team_id;
DROP VIEW public.team_person;
DROP TABLE public.team_invite;
DROP TABLE public.team_member;
DROP TABLE public.team;
DELETE FROM public.schema_migration WHERE version='000190_teams';
COMMIT;
