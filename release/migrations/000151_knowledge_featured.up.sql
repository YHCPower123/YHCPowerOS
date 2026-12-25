BEGIN;
-- The articles that the knowledge library shows first, in order. Empty means: the first article of each category.
ALTER TABLE public.platform_knowledge_head ADD COLUMN featured text[] NOT NULL DEFAULT '{}'
    CONSTRAINT platform_knowledge_head_featured_check CHECK (cardinality(featured)<=8 AND array_position(featured,NULL) IS NULL);
GRANT UPDATE (featured) ON public.platform_knowledge_head TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000151_knowledge_featured');
COMMIT;
