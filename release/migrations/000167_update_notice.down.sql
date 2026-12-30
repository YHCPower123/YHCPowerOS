BEGIN;
DROP TABLE public.update_notice;
DELETE FROM public.schema_migration WHERE version = '000167_update_notice';
COMMIT;
