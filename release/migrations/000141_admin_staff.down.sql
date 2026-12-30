BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.admin_staff) OR EXISTS(SELECT 1 FROM public.admin_operation_log) THEN
  RAISE EXCEPTION 'Refusing to remove admin staff or operation records';
 END IF;
END $$;
DROP FUNCTION public.admin_waiting_drafts();
DROP FUNCTION public.admin_staff_member(text,text);
DROP TABLE public.admin_operation_log;
DROP TABLE public.admin_staff;
DELETE FROM public.schema_migration WHERE version='000141_admin_staff';
COMMIT;
