BEGIN;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000100_desktop_home_info' THEN
        RAISE EXCEPTION 'PLATFORM_KNOWLEDGE_REQUIRES_000100';
    END IF;
END $$;

CREATE TABLE public.platform_knowledge_head (
    singleton boolean PRIMARY KEY CHECK (singleton),
    revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991)
);
INSERT INTO public.platform_knowledge_head VALUES (true, 1);

CREATE TABLE public.platform_knowledge_category (
    id text PRIMARY KEY,
    label text NOT NULL UNIQUE,
    position integer NOT NULL,
    revision bigint NOT NULL
);

CREATE TABLE public.platform_knowledge_article (
    id text PRIMARY KEY,
    external_key text UNIQUE,
    draft jsonb NOT NULL,
    revision bigint NOT NULL,
    updated_by uuid NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    last_version integer NOT NULL DEFAULT 0,
    active_version integer,
    CHECK (active_version IS NULL OR active_version = last_version)
);

CREATE TABLE public.platform_knowledge_version (
    article_id text NOT NULL REFERENCES public.platform_knowledge_article(id) ON DELETE CASCADE,
    version integer NOT NULL CHECK (version > 0),
    content jsonb NOT NULL,
    desktop boolean NOT NULL,
    ai boolean NOT NULL,
    published_by uuid NOT NULL,
    published_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (article_id, version),
    CHECK (desktop OR ai)
);

REVOKE ALL ON public.platform_knowledge_head, public.platform_knowledge_category,
    public.platform_knowledge_article, public.platform_knowledge_version FROM PUBLIC, yhcpower_runtime;
GRANT SELECT, UPDATE (revision) ON public.platform_knowledge_head TO yhcpower_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_knowledge_category, public.platform_knowledge_article TO yhcpower_runtime;
GRANT SELECT, INSERT ON public.platform_knowledge_version TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000101_platform_knowledge');
COMMIT;
