BEGIN;
UPDATE public.calculation_rule_state s SET revision=s.revision+1,draft=NULL,updated_at=now(),
 published_revision=(SELECT max(x.published_revision) FROM public.calculation_rule_release x
  WHERE x.country_code=s.country_code AND x.rule_key=s.rule_key AND x.note<>'最后四个旧场景也换成新画的')
WHERE s.rule_key='SCENES_3D';
DELETE FROM public.calculation_rule_release WHERE rule_key='SCENES_3D' AND note='最后四个旧场景也换成新画的';
DELETE FROM public.schema_migration WHERE version='000154_scenes_3d_reworked';
COMMIT;
