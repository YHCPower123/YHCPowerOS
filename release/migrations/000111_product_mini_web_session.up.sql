BEGIN;

CREATE FUNCTION public.product_mini_web_session(app text, open_id text, union_id text, token text, verified_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    owner_id uuid;
    account public.product_user_account%ROWTYPE;
    expiry timestamptz := now() + interval '8 hours';
BEGIN
    IF app IS DISTINCT FROM 'wx0000000000000001' OR COALESCE(token, '') !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'ACCOUNT_SESSION_REQUIRED';
    END IF;
    IF verified_token IS NOT NULL THEN
        SELECT s.user_id INTO owner_id FROM public.product_user_session s
            WHERE s.token_hash = verified_token AND s.expires_at > now();
        IF owner_id IS NULL THEN RAISE EXCEPTION 'ACCOUNT_SESSION_REQUIRED'; END IF;
    ELSE
        owner_id := public.product_wechat_identity(app, open_id, union_id);
        IF owner_id IS NULL THEN RETURN NULL; END IF;
    END IF;

    SELECT * INTO account FROM public.product_user_account u WHERE u.user_id = owner_id FOR UPDATE;
    IF account.user_id IS NULL OR account.status <> 'ACTIVE' THEN RAISE EXCEPTION 'ACCOUNT_SESSION_REQUIRED'; END IF;
    IF verified_token IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.product_user_session s WHERE s.token_hash = verified_token AND s.expires_at > now()
    ) THEN RAISE EXCEPTION 'ACCOUNT_SESSION_REQUIRED'; END IF;
    PERFORM public.product_wechat_identity(app, open_id, union_id, owner_id);
    DELETE FROM public.product_user_session s WHERE s.user_id = owner_id AND s.expires_at <= now();
    IF (SELECT count(*) FROM public.product_user_session s WHERE s.user_id = owner_id) >= 32 THEN
        RAISE EXCEPTION 'ACCOUNT_SESSION_REQUIRED';
    END IF;
    INSERT INTO public.product_user_session (token_hash, user_id, expires_at) VALUES (token, owner_id, expiry);
    RETURN jsonb_build_object('userId', owner_id, 'displayName', account.display_name, 'expiresAt', expiry);
END;
$$;
ALTER FUNCTION public.product_mini_web_session(text, text, text, text, text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_mini_web_session(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_mini_web_session(text, text, text, text, text) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000111_product_mini_web_session');
COMMIT;
