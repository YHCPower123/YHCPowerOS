BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.work_order) OR EXISTS(SELECT 1 FROM public.project_device) OR EXISTS(SELECT 1 FROM public.project_due_date)
  OR EXISTS(SELECT 1 FROM public.project_transfer WHERE accepted_at IS NOT NULL) OR EXISTS(SELECT 1 FROM public.platform_project WHERE retired_on IS NOT NULL) THEN
  RAISE EXCEPTION 'Refusing to remove what users wrote down about their projects';
 END IF;
END $$;
DROP FUNCTION public.project_due_remind(timestamptz);
DROP VIEW public.project_due_item;
DROP VIEW public.project_transfer_log;
DROP TABLE public.project_transfer;
ALTER TABLE public.platform_project DROP COLUMN retired_on, DROP COLUMN retired_reason;
DROP TABLE public.project_due_job,public.project_due_sent,public.project_due_date,public.project_device;
DELETE FROM public.build_template WHERE use='ORDER';
ALTER TABLE public.build_template DROP COLUMN use;
ALTER TABLE public.build_step DROP CONSTRAINT build_step_place;
ALTER TABLE public.build_step DROP CONSTRAINT build_step_work_order;
ALTER TABLE public.build_step DROP COLUMN work_order_id;
ALTER TABLE public.build_step ADD CONSTRAINT build_step_project_id_position_key UNIQUE(project_id,position) DEFERRABLE INITIALLY DEFERRED;
DROP TABLE public.work_order;
DELETE FROM public.schema_migration WHERE version='000193_project_upkeep';
COMMIT;
