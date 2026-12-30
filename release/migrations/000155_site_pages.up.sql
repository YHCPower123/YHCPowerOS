BEGIN;
-- What the public download page shows, edited in the admin.
CREATE TABLE public.product_download_settings (
    singleton boolean PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
    content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.product_download_settings(content) VALUES (jsonb_build_object(
    'version', '0.1.87', 'sizeBytes', 315781984,
    'sha256', '21e4438c1b5bd15585c33a59a7e5680ed9dbbce9589c0f89a976c665af96b3d5',
    'serverUrl', '',
    'channels', jsonb_build_array(
        jsonb_build_object('id', 'baidu', 'url', 'https://pan.baidu.com/s/18rm07FYV-z6VsNwP68P_vg?pwd=ra2u', 'code', 'ra2u', 'enabled', true),
        jsonb_build_object('id', 'quark', 'url', 'https://pan.quark.cn/s/61331795b2db?pwd=g86C', 'code', 'g86C', 'enabled', true),
        jsonb_build_object('id', 'wework', 'url', '', 'code', '', 'enabled', false),
        jsonb_build_object('id', 'feishu', 'url', '', 'code', '', 'enabled', false))));
ALTER TABLE public.product_download_settings OWNER TO yhcpower_app;
REVOKE ALL ON public.product_download_settings FROM PUBLIC, yhcpower_runtime;
GRANT SELECT ON public.product_download_settings TO yhcpower_runtime;
GRANT UPDATE (revision, content, updated_by, updated_at) ON public.product_download_settings TO yhcpower_runtime;

-- One welcome text for each follower of the official account. Only a hash of the follower is kept.
CREATE TABLE public.service_account_welcome (
    subject text PRIMARY KEY CHECK (subject ~ '^[0-9a-f]{64}$'),
    welcomed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.service_account_welcome OWNER TO yhcpower_app;
REVOKE ALL ON public.service_account_welcome FROM PUBLIC, yhcpower_runtime;
GRANT SELECT, INSERT ON public.service_account_welcome TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000155_site_pages');
COMMIT;
