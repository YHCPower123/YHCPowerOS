BEGIN;

CREATE TABLE public.login_announcement (
    singleton boolean PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
    enabled boolean NOT NULL DEFAULT FALSE,
    auto_close_seconds integer NOT NULL DEFAULT 0 CHECK (auto_close_seconds BETWEEN 0 AND 600),
    title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 80),
    body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 20000),
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (NOT enabled OR (btrim(title) <> '' AND btrim(body) <> ''))
);

INSERT INTO public.login_announcement DEFAULT VALUES;
ALTER TABLE public.login_announcement OWNER TO yhcpower_app;
REVOKE ALL ON public.login_announcement FROM PUBLIC, yhcpower_runtime;
GRANT SELECT ON public.login_announcement TO yhcpower_runtime;
GRANT UPDATE (revision, enabled, auto_close_seconds, title, body, updated_by, updated_at)
ON public.login_announcement TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000130_login_announcement');
COMMIT;
