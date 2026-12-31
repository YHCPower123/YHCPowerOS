BEGIN;
-- The rule goes back to the version before, unless it was changed since.
UPDATE public.calculation_rule_state s SET revision=s.revision+1,updated_at=now(),published_revision=s.published_revision-1,draft=s.draft #- '{modules,project-hall}'
FROM public.calculation_rule_release r WHERE r.country_code=s.country_code AND r.rule_key=s.rule_key AND r.published_revision=s.published_revision
 AND s.rule_key='ACCOUNT_ACCESS' AND r.published_by IS NULL AND r.note='增加项目大厅，默认不显示';
DELETE FROM public.calculation_rule_release r USING public.calculation_rule_state s
WHERE r.rule_key='ACCOUNT_ACCESS' AND s.rule_key=r.rule_key AND s.country_code=r.country_code AND r.published_revision=s.published_revision+1
 AND r.published_by IS NULL AND r.note='增加项目大厅，默认不显示';
DROP FUNCTION public.project_hall_grant_names();
DROP TABLE public.project_hall_grant;
DELETE FROM public.schema_migration WHERE version='000186_project_hall_access';
COMMIT;
