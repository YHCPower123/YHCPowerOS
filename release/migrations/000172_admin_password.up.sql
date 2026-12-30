BEGIN;
-- The owner may sign in to the admin with a password. Only slow hashes are kept, never the password or a session token.
CREATE TABLE public.admin_password (
 only_row boolean PRIMARY KEY DEFAULT true CHECK(only_row),
 user_id uuid NOT NULL,
 display_name text NOT NULL CHECK(char_length(btrim(display_name)) BETWEEN 1 AND 40),
 password_hash text NOT NULL CHECK(char_length(password_hash) BETWEEN 40 AND 400),
 used_code text CHECK(used_code ~ '^[0-9a-f]{64}$'),
 changed_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN public.admin_password.used_code IS 'Digest of the setup code that was used last; it works only once.';
CREATE TABLE public.admin_password_session (
 token_hash text PRIMARY KEY CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL CHECK(expires_at>created_at)
);
ALTER TABLE public.admin_password OWNER TO yhcpower_app;
ALTER TABLE public.admin_password_session OWNER TO yhcpower_app;
REVOKE ALL ON public.admin_password,public.admin_password_session FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE ON public.admin_password TO yhcpower_runtime;
GRANT SELECT,INSERT,DELETE ON public.admin_password_session TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000172_admin_password');
COMMIT;
