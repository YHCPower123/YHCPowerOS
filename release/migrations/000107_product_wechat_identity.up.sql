BEGIN;

CREATE TABLE public.product_wechat_open_identity (
    app_id text NOT NULL CHECK (app_id ~ '^wx[0-9a-f]{16}$'),
    open_id text NOT NULL CHECK (open_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
    PRIMARY KEY (app_id, open_id),
    UNIQUE (app_id, user_id)
);

CREATE TABLE public.product_wechat_union_identity (
    union_id text PRIMARY KEY CHECK (union_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    user_id uuid UNIQUE NOT NULL REFERENCES public.product_user_account(user_id)
);

ALTER TABLE public.product_wechat_open_identity OWNER TO yhcpower_app;
ALTER TABLE public.product_wechat_union_identity OWNER TO yhcpower_app;
REVOKE ALL ON public.product_wechat_open_identity, public.product_wechat_union_identity FROM PUBLIC, yhcpower_runtime;

-- The identity workflow passes values already verified with WeChat. A non-null
-- account ID requires separate proof of ownership or a confirmed registration.
CREATE FUNCTION public.product_wechat_identity(p_app text, p_open text, p_union text, p_user uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    open_owner uuid;
    union_owner uuid;
    owner uuid;
BEGIN
    IF COALESCE(p_app, '') !~ '^wx[0-9a-f]{16}$'
        OR COALESCE(p_open, '') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR (p_union IS NOT NULL AND p_union !~ '^[A-Za-z0-9_-]{1,128}$') THEN
        RAISE EXCEPTION 'WECHAT_IDENTITY_INPUT_INVALID';
    END IF;

    SELECT user_id INTO open_owner FROM public.product_wechat_open_identity WHERE app_id = p_app AND open_id = p_open;
    SELECT user_id INTO union_owner FROM public.product_wechat_union_identity WHERE union_id = p_union;
    owner := COALESCE(p_user, open_owner, union_owner);
    IF owner IS NULL THEN
        RETURN NULL;
    END IF;

    IF (open_owner IS NOT NULL AND open_owner <> owner)
        OR (union_owner IS NOT NULL AND union_owner <> owner)
        OR (p_union IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.product_wechat_union_identity WHERE user_id = owner AND union_id <> p_union
        )) OR EXISTS (
            SELECT 1 FROM public.product_wechat_open_identity WHERE app_id = p_app AND user_id = owner AND open_id <> p_open
        ) THEN
        RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.product_user_account WHERE user_id = owner AND status = 'ACTIVE') THEN
        RAISE EXCEPTION 'ACCOUNT_SESSION_REQUIRED';
    END IF;

    IF p_user IS NOT NULL THEN
        INSERT INTO public.product_wechat_open_identity VALUES (p_app, p_open, owner)
        ON CONFLICT (app_id, open_id) DO NOTHING;
        IF NOT EXISTS (SELECT 1 FROM public.product_wechat_open_identity
                       WHERE app_id = p_app AND open_id = p_open AND user_id = owner) THEN
            RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT';
        END IF;
        IF p_union IS NOT NULL THEN
            INSERT INTO public.product_wechat_union_identity VALUES (p_union, owner)
            ON CONFLICT (union_id) DO NOTHING;
            IF NOT EXISTS (SELECT 1 FROM public.product_wechat_union_identity
                           WHERE union_id = p_union AND user_id = owner) THEN
                RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT';
            END IF;
        END IF;
    END IF;
    RETURN owner;
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT';
END;
$$;

ALTER FUNCTION public.product_wechat_identity(text, text, text, uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_wechat_identity(text, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_wechat_identity(text, text, text, uuid) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000107_product_wechat_identity');
COMMIT;
