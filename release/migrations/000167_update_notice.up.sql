BEGIN;
-- What the desktop says when a newer version is on the download page. The version itself is kept
-- there (product_download_settings); `version` here names the release that `notes` were written for,
-- so notes of an earlier release are never shown for a newer one.
CREATE TABLE public.update_notice (
    singleton boolean PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
    content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.update_notice(content) VALUES (jsonb_build_object('enabled', true, 'version', '', 'notes', ''));
ALTER TABLE public.update_notice OWNER TO yhcpower_app;
REVOKE ALL ON public.update_notice FROM PUBLIC, yhcpower_runtime;
GRANT SELECT ON public.update_notice TO yhcpower_runtime;
GRANT UPDATE (revision, content, updated_by, updated_at) ON public.update_notice TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000167_update_notice');
COMMIT;
