BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.calculation_rule_state WHERE rule_key='REGION_DATA' AND (draft IS NOT NULL OR published_revision>1)) THEN
  RAISE EXCEPTION 'Refusing to remove maintained region data rules';
 END IF;
END $$;
DELETE FROM public.calculation_rule_state WHERE rule_key='REGION_DATA';
DELETE FROM public.calculation_rule_release WHERE rule_key='REGION_DATA';
DROP VIEW public.tou_effective_area_source;
DELETE FROM public.schema_migration WHERE version='000142_region_data_rule';
COMMIT;
