BEGIN;
-- The administrator site signs in through the official account while products use the mini program. Its
-- session is read only through a server-derived 'admin-v1:' proof. This was a separate step for the test
-- server only, so a newly installed server refused every confirmed administrator.
CREATE OR REPLACE FUNCTION public.staging_wechat_desktop_session(current_hash text, next_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE found_session record;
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
    IF next_hash IS NOT NULL THEN
        UPDATE public.product_user_session s
          SET token_hash = next_hash, local_wechat_issued_at = now(), expires_at = now() + interval '168 hours'
          WHERE s.token_hash = current_hash AND s.expires_at > now() AND s.local_wechat_remember
            AND s.staging_official_wechat AND s.local_wechat_issued_at <= now()
            AND EXISTS (SELECT 1 FROM public.product_user_account u
                        WHERE u.user_id = s.user_id AND u.status = 'ACTIVE');
        IF NOT FOUND THEN RETURN NULL; END IF;
    END IF;
    SELECT u.user_id, u.login_name, u.display_name, s.expires_at, s.local_wechat_issued_at, w.app_id, w.open_id INTO found_session
      FROM public.product_user_session s JOIN public.product_user_account u USING (user_id)
      JOIN public.product_wechat_open_identity w ON w.user_id = u.user_id AND w.app_id = 'wx0000000000000002'
      WHERE s.token_hash = COALESCE(next_hash, current_hash) AND s.expires_at > now()
        AND s.staging_official_wechat AND s.local_wechat_issued_at <= now() AND u.status = 'ACTIVE';
    IF NOT FOUND THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('userId', found_session.user_id, 'loginName', found_session.login_name,
      'displayName', found_session.display_name, 'wechatAppId', found_session.app_id, 'wechatOpenId', found_session.open_id, 'expiresAt', found_session.expires_at,
      'expiresAtEpochSeconds', floor(extract(epoch FROM found_session.expires_at))::bigint,
      'issuedAtEpochSeconds', floor(extract(epoch FROM found_session.local_wechat_issued_at))::bigint);
END;
$function$;
INSERT INTO public.schema_migration(version) VALUES ('000156_admin_official_session');
COMMIT;
