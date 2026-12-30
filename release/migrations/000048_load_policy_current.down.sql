BEGIN;
-- Rollback cannot silently destroy either a draft or a current published value.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.load_policy_state) THEN
    RAISE EXCEPTION 'LOAD_POLICY_NONEMPTY_ROLLBACK_REFUSED';
  END IF;
END $$;
DROP FUNCTION public.load_policy_write(text,text,jsonb,uuid);
DROP FUNCTION public.load_policy_admin_state(text);
DROP FUNCTION public.load_policy_current(text);
DROP FUNCTION public.load_policy_valid_draft(jsonb);
DROP TABLE public.load_policy_state;
DELETE FROM public.schema_migration WHERE version='000048_load_policy_current';
COMMIT;
