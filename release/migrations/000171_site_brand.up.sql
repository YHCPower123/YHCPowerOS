BEGIN;
-- The name and logo of this site, set in the admin. Empty means the ones that come with the program.
CREATE TABLE public.site_brand (
 only_row boolean PRIMARY KEY DEFAULT true CHECK(only_row),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 9007199254740991),
 name text CHECK(char_length(btrim(name)) BETWEEN 1 AND 40),
 logo bytea CHECK(octet_length(logo) BETWEEN 1 AND 2097152),
 updated_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.site_brand OWNER TO yhcpower_app;
INSERT INTO public.site_brand DEFAULT VALUES;
REVOKE ALL ON public.site_brand FROM PUBLIC,yhcpower_runtime;
GRANT SELECT ON public.site_brand TO yhcpower_runtime;
GRANT UPDATE(revision,name,logo,updated_by,updated_at) ON public.site_brand TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000171_site_brand');
COMMIT;
