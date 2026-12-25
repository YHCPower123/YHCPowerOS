BEGIN;
LOCK TABLE public.platform_knowledge_head IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000101_platform_knowledge'
        OR EXISTS (SELECT FROM public.platform_knowledge_article)
        OR EXISTS (SELECT FROM public.platform_knowledge_category) THEN
        RAISE EXCEPTION 'PLATFORM_KNOWLEDGE_ROLLBACK_WOULD_DISCARD_DATA';
    END IF;
END $$;
DROP TABLE public.platform_knowledge_version, public.platform_knowledge_article,
    public.platform_knowledge_category, public.platform_knowledge_head;
DELETE FROM public.schema_migration WHERE version='000101_platform_knowledge';
COMMIT;
