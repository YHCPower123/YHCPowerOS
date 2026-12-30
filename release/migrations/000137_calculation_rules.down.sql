BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.calculation_rule_release WHERE published_revision>1)
  OR EXISTS(SELECT 1 FROM public.calculation_rule_state WHERE draft IS NOT NULL) THEN
  RAISE EXCEPTION 'Refusing to remove maintained calculation rules';
 END IF;
END $$;
DROP TABLE public.calculation_rule_state;
DROP TABLE public.calculation_rule_release;
DELETE FROM public.schema_migration WHERE version='000137_calculation_rules';
COMMIT;
