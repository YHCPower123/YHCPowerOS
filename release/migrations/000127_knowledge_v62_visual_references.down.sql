BEGIN;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000127_knowledge_v62_visual_references' THEN
        RAISE EXCEPTION 'KNOWLEDGE_V62_VISUAL_REFERENCES_ROLLBACK_REFUSED';
    END IF;
END $$;

UPDATE public.platform_knowledge_head SET revision=revision+1 WHERE singleton;
DELETE FROM public.schema_migration WHERE version='000127_knowledge_v62_visual_references';
COMMIT;
