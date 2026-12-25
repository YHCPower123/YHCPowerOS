BEGIN;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000101_platform_knowledge' THEN
        RAISE EXCEPTION 'KNOWLEDGE_WECHAT_SYNC_REQUIRES_000101';
    END IF;
END $$;

ALTER TABLE public.platform_knowledge_article ADD COLUMN wechat_source_digest text
    CHECK (wechat_source_digest IS NULL OR (wechat_source_digest ~ '^[0-9a-f]{64}$' AND external_key IS NOT NULL));

CREATE TABLE public.platform_knowledge_wechat_sync (
    singleton boolean PRIMARY KEY CHECK (singleton),
    revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
    account text,
    category_id text REFERENCES public.platform_knowledge_category(id) ON DELETE SET NULL,
    visibility text NOT NULL CHECK (visibility IN ('GUEST', 'LOGIN', 'OEM')),
    enabled boolean NOT NULL,
    configured_by uuid,
    last_attempt_at timestamptz,
    last_result jsonb
);
INSERT INTO public.platform_knowledge_wechat_sync(singleton, revision, visibility, enabled)
    VALUES (true, 1, 'LOGIN', false);

REVOKE ALL ON public.platform_knowledge_wechat_sync FROM PUBLIC, yhcpower_runtime;
GRANT SELECT, UPDATE ON public.platform_knowledge_wechat_sync TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000102_knowledge_wechat_sync');
COMMIT;
