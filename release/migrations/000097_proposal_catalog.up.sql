BEGIN;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000096_optimization_plugin' THEN
        RAISE EXCEPTION 'PROPOSAL_CATALOG_REQUIRES_000096';
    END IF;
END $$;

CREATE TABLE public.proposal_catalog_entry (
    country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
    kind text NOT NULL,
    entry_id text NOT NULL,
    revision bigint NOT NULL CHECK (revision > 0 AND revision <= 9007199254740991),
    draft jsonb CHECK (draft IS NULL OR jsonb_typeof(draft) = 'object'),
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (country_code, kind, entry_id),
    CHECK (
        (kind = 'templates' AND entry_id IN ('brief-v1', 'detail-v1'))
        OR (kind = 'companies' AND entry_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
    )
);

CREATE TABLE public.proposal_catalog_release (
    country_code text NOT NULL,
    kind text NOT NULL,
    entry_id text NOT NULL,
    version bigint NOT NULL CHECK (version > 0 AND version <= 9007199254740991),
    content jsonb NOT NULL CHECK (
        jsonb_typeof(content) = 'object'
        AND content ? 'name' AND jsonb_typeof(content->'name') = 'string'
        AND length(btrim(content->>'name')) > 0
        AND NOT (content ?| ARRAY['id', 'version', 'formatCodes', 'countryCode', 'ownerOemId'])
    ),
    published_by uuid,
    published_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (country_code, kind, entry_id, version),
    FOREIGN KEY (country_code, kind, entry_id)
        REFERENCES public.proposal_catalog_entry (country_code, kind, entry_id)
);

-- Built-in template releases for the two existing Admin catalog countries.
-- Company profiles require business-supplied information, so there is no company seed.
INSERT INTO public.proposal_catalog_entry (country_code, kind, entry_id, revision)
SELECT country, 'templates', template_id, 1
FROM (VALUES ('CN'), ('VN')) AS countries(country)
CROSS JOIN (VALUES ('brief-v1'), ('detail-v1')) AS templates(template_id);

INSERT INTO public.proposal_catalog_release (country_code, kind, entry_id, version, content)
SELECT country_code, kind, entry_id, 1, jsonb_build_object('name',
    CASE entry_id WHEN 'brief-v1' THEN '简版方案' ELSE '详细方案' END)
FROM public.proposal_catalog_entry;

REVOKE ALL ON public.proposal_catalog_entry, public.proposal_catalog_release FROM PUBLIC, yhcpower_runtime;
GRANT SELECT, INSERT ON public.proposal_catalog_entry, public.proposal_catalog_release TO yhcpower_runtime;
GRANT UPDATE (revision, draft, updated_by, updated_at) ON public.proposal_catalog_entry TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000097_proposal_catalog');
COMMIT;
