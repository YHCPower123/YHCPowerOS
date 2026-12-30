BEGIN;
ALTER TABLE public.platform_knowledge_head DROP COLUMN featured;
DELETE FROM public.schema_migration WHERE version='000151_knowledge_featured';
COMMIT;
