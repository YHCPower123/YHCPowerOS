BEGIN;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000126_platform_contact_wechat_support' THEN
        RAISE EXCEPTION 'KNOWLEDGE_V62_VISUAL_REFERENCES_REQUIRES_000126';
    END IF;
END $$;

UPDATE public.platform_knowledge_head SET revision=revision+1 WHERE singleton;
INSERT INTO public.schema_migration(version) VALUES ('000127_knowledge_v62_visual_references');
COMMIT;
