BEGIN;
LOCK TABLE public.platform_knowledge_head IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.platform_knowledge_wechat_sync IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000102_knowledge_wechat_sync'
        OR EXISTS (SELECT FROM public.platform_knowledge_article WHERE wechat_source_digest IS NOT NULL)
        OR EXISTS (SELECT FROM public.platform_knowledge_wechat_sync WHERE configured_by IS NOT NULL) THEN
        RAISE EXCEPTION 'KNOWLEDGE_WECHAT_SYNC_ROLLBACK_WOULD_DISCARD_DATA';
    END IF;
END $$;
DROP TABLE public.platform_knowledge_wechat_sync;
ALTER TABLE public.platform_knowledge_article DROP COLUMN wechat_source_digest;
DELETE FROM public.schema_migration WHERE version='000102_knowledge_wechat_sync';
COMMIT;
