BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.data_import_batch WHERE status IN ('WAITING','PUBLISHED')) THEN
  RAISE EXCEPTION 'Refusing to remove import records';
 END IF;
END $$;
DROP TABLE public.data_import_batch;
DELETE FROM public.schema_migration WHERE version='000144_data_import_batch';
COMMIT;
