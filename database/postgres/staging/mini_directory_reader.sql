-- Test product readers and isolated test admin reads only, after 000136. Not a production migration.
-- Keep the existing signature, owner and ACL. A browser, retired official-account
-- ticket or an expired desktop session must never authenticate through the mini-program reader.
CREATE OR REPLACE FUNCTION public.staging_wechat_desktop_session(current_hash text, next_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    -- Only a server-derived platform-admin proof can match this class of
    -- non-renewable 8h sessions. A plain stored digest is never a read proof.
    -- The admin API still validates the exact configured official identity.
    IF current_hash ~ '^admin-v1:[0-9a-f]{64}$' THEN
        IF next_hash IS NOT NULL THEN RETURN NULL; END IF;
        RETURN (
            SELECT jsonb_build_object(
                'userId', u.user_id, 'displayName', u.display_name, 'expiresAt', s.expires_at,
                'wechatAppId', w.app_id, 'wechatOpenId', w.open_id)
            FROM public.product_user_session s
            JOIN public.product_user_account u USING (user_id)
            JOIN public.product_wechat_open_identity w ON w.user_id = u.user_id
                AND w.app_id = 'wx0000000000000002'
            WHERE s.token_hash = encode(sha256(convert_to('stage-admin-store:' || current_hash, 'UTF8')), 'hex')
                AND s.staging_official_wechat AND NOT s.mini_desktop
                AND NOT s.local_wechat_remember AND s.local_wechat_issued_at <= now()
                AND s.expires_at <= s.local_wechat_issued_at + interval '8 hours'
                AND s.expires_at > now() AND u.status = 'ACTIVE'
        );
    END IF;
    IF current_hash IS NULL OR current_hash !~ '^[0-9a-f]{64}$'
        OR (next_hash IS NOT NULL AND next_hash !~ '^[0-9a-f]{64}$') THEN
        RETURN NULL;
    END IF;
    RETURN NULLIF(public.product_mini_entry('mini-session',
        jsonb_build_object('proof',current_hash,'next',next_hash)), '{}'::jsonb);
END;
$$;
