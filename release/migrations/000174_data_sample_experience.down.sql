BEGIN;
UPDATE public.data_grant SET kinds=array_remove(kinds,'experience'),revision=revision+1,updated_at=now() WHERE sample;
DELETE FROM public.schema_migration WHERE version='000174_data_sample_experience';
COMMIT;
