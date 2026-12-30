BEGIN;

-- Administrator scans stay apart from product scans: another table, another scene prefix, and
-- the API only forwards the one configured identity.
CREATE TABLE public.product_mini_admin_scan(
    id text PRIMARY KEY CHECK (id ~ '^ad3c15a0[0-9a-f]{24}$'),
    desktop_hash text NOT NULL CHECK (desktop_hash ~ '^[a-f0-9]{64}$'),
    expires_at timestamptz NOT NULL,
    open_id text,
    confirmed_user uuid REFERENCES public.product_user_account(user_id)
);
ALTER TABLE public.product_mini_admin_scan OWNER TO yhcpower_app;
REVOKE ALL ON public.product_mini_admin_scan FROM PUBLIC, yhcpower_runtime;

CREATE FUNCTION public.product_mini_admin(operation text, body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    mini constant text := 'wx0000000000000001';
    scan public.product_mini_admin_scan%ROWTYPE;
    owner_id uuid;
    expiry timestamptz;
    proof text := body->>'proof';
    oid text := body->>'openId';
BEGIN
    IF operation = 'mini-admin-session' THEN
        -- Neither desktop nor web product sessions match: the desktop ones are marked, web ones have no
        -- issue time, and the API derives this proof for the administrator site only.
        RETURN COALESCE((
            SELECT jsonb_build_object('userId', u.user_id, 'displayName', u.display_name, 'expiresAt', s.expires_at,
                                      'wechatAppId', mini, 'wechatOpenId', m.open_id)
            FROM public.product_user_session s
            JOIN public.product_user_account u USING (user_id)
            JOIN public.product_mini_member m USING (user_id)
            WHERE s.token_hash = proof AND NOT s.mini_desktop AND NOT s.staging_official_wechat
              AND s.local_wechat_issued_at <= now() AND NOT s.local_wechat_remember
              AND s.expires_at <= s.local_wechat_issued_at + interval '8 hours'
              AND s.expires_at > now() AND u.status = 'ACTIVE'), '{}'::jsonb);
    END IF;
    IF operation = 'mini-admin-start' THEN
        DELETE FROM public.product_mini_admin_scan WHERE expires_at <= now();
        INSERT INTO public.product_mini_admin_scan(id, desktop_hash, expires_at)
          VALUES (body->>'id', proof, now() + interval '5 minutes') RETURNING expires_at INTO expiry;
        RETURN jsonb_build_object('expiresAt', expiry);
    END IF;
    SELECT * INTO scan FROM public.product_mini_admin_scan WHERE id = body->>'id' FOR UPDATE;
    IF NOT FOUND OR scan.expires_at <= now() THEN RETURN '{"state":"expired"}'; END IF;
    IF operation IN ('mini-admin-poll', 'mini-admin-cancel') THEN
        IF proof IS DISTINCT FROM scan.desktop_hash THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
        IF operation = 'mini-admin-cancel' THEN
            DELETE FROM public.product_mini_admin_scan WHERE id = scan.id;
            RETURN '{"state":"used"}';
        END IF;
        IF scan.confirmed_user IS NULL THEN
            RETURN jsonb_build_object('state', CASE WHEN scan.open_id IS NULL THEN 'waiting' ELSE 'scanned' END);
        END IF;
        PERFORM 1 FROM public.product_user_account WHERE user_id = scan.confirmed_user AND status = 'ACTIVE' FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
        DELETE FROM public.product_user_session WHERE user_id = scan.confirmed_user AND expires_at <= now();
        IF (SELECT count(*) FROM public.product_user_session WHERE user_id = scan.confirmed_user) >= 32 THEN
            RAISE EXCEPTION 'WECHAT_LOGIN_THROTTLED';
        END IF;
        INSERT INTO public.product_user_session(token_hash, user_id, expires_at, local_wechat_issued_at, local_wechat_remember)
          VALUES (body->>'tokenHash', scan.confirmed_user, now() + interval '8 hours', now(), false);
        DELETE FROM public.product_mini_admin_scan WHERE id = scan.id;
        RETURN '{"state":"confirmed"}';
    END IF;
    IF operation NOT IN ('mini-admin-identify', 'mini-admin-confirm') OR body->>'appId' IS DISTINCT FROM mini
        OR scan.confirmed_user IS NOT NULL THEN
        RAISE EXCEPTION 'WECHAT_LOGIN_SESSION';
    END IF;
    SELECT m.user_id INTO owner_id FROM public.product_mini_member m JOIN public.product_user_account u USING (user_id)
      WHERE m.open_id = oid AND u.status = 'ACTIVE';
    IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_SESSION_REQUIRED'; END IF;
    IF operation = 'mini-admin-identify' THEN
        IF scan.open_id IS NOT NULL AND scan.open_id <> oid THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
        UPDATE public.product_mini_admin_scan SET open_id = oid WHERE id = scan.id;
        RETURN '{"state":"known"}';
    END IF;
    IF scan.open_id IS DISTINCT FROM oid THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
    UPDATE public.product_mini_admin_scan SET confirmed_user = owner_id WHERE id = scan.id;
    RETURN '{"state":"confirmed"}';
END;
$$;
ALTER FUNCTION public.product_mini_admin(text, jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_mini_admin(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_mini_admin(text, jsonb) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000138_mini_admin_login');
COMMIT;
