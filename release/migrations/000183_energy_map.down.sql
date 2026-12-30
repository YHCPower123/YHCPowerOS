BEGIN;
-- The rule goes back to the version before, unless it was changed since.
UPDATE public.calculation_rule_state s SET revision=s.revision+1,updated_at=now(),published_revision=s.published_revision-1,draft=s.draft #- '{modules,energy-map}'
FROM public.calculation_rule_release r WHERE r.country_code=s.country_code AND r.rule_key=s.rule_key AND r.published_revision=s.published_revision
 AND s.rule_key='ACCOUNT_ACCESS' AND r.published_by IS NULL AND r.note='增加新能源地图，暂不开放';
DELETE FROM public.calculation_rule_release r USING public.calculation_rule_state s
WHERE r.rule_key='ACCOUNT_ACCESS' AND s.rule_key=r.rule_key AND s.country_code=r.country_code AND r.published_revision=s.published_revision+1
 AND r.published_by IS NULL AND r.note='增加新能源地图，暂不开放';
DROP TABLE public.energy_map_company_request,public.energy_map_company,public.energy_map_contribution,public.energy_map_use,public.energy_map_settings,public.energy_map_publication,public.energy_map_file,
 public.energy_map_batch_row,public.energy_map_batch,public.energy_map_figure,public.energy_map_history,public.energy_map_item;
DELETE FROM public.publication_clock WHERE kind='ENERGY_MAP';
DELETE FROM public.schema_migration WHERE version='000183_energy_map';
COMMIT;
