BEGIN;

ALTER TABLE public.product_user_session ADD COLUMN staging_official_wechat boolean NOT NULL DEFAULT false;

-- Carry forward active sessions issued by the previous SMS-based staging flow.
UPDATE public.product_user_session s
SET staging_official_wechat = true
WHERE s.local_wechat_issued_at IS NOT NULL AND s.expires_at > now()
  AND EXISTS (SELECT 1 FROM public.staging_wechat_phone p
              JOIN public.product_wechat_open_identity w USING (user_id)
              WHERE p.user_id = s.user_id AND w.app_id = 'wx0000000000000002');

CREATE OR REPLACE FUNCTION public.staging_wechat_login_action(operation text, body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    challenge public.staging_wechat_login%ROWTYPE;
    account public.product_user_account%ROWTYPE;
    owner uuid;
    expiry timestamptz;
    keep_session boolean := COALESCE(body->'remember' = 'true'::jsonb, false);
BEGIN
    IF COALESCE(body->>'id', '') !~ '^[a-f0-9]{32}$' THEN RAISE EXCEPTION 'WECHAT_LOGIN_INPUT'; END IF;
    IF operation = 'start' THEN
        DELETE FROM public.staging_wechat_login WHERE expires_at < now();
        INSERT INTO public.staging_wechat_login (id, desktop_hash, expires_at)
          VALUES (body->>'id', body->>'proof', now() + interval '10 minutes')
          RETURNING expires_at INTO expiry;
        RETURN jsonb_build_object('expiresAt', expiry);
    END IF;
    SELECT * INTO challenge FROM public.staging_wechat_login WHERE id = body->>'id' FOR UPDATE;
    IF NOT FOUND OR challenge.expires_at <= now() THEN
        RETURN jsonb_build_object('state', 'expired');
    END IF;
    IF operation IN ('poll', 'cancel') THEN
        IF challenge.desktop_hash IS DISTINCT FROM body->>'proof' THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
        IF operation = 'cancel' THEN
            DELETE FROM public.staging_wechat_login WHERE id = challenge.id;
            RETURN jsonb_build_object('state', 'used');
        END IF;
        IF NOT challenge.completed THEN
            RETURN jsonb_build_object('state', CASE WHEN challenge.app_id IS NULL THEN 'waiting' ELSE 'scanned' END);
        END IF;
        SELECT * INTO account FROM public.product_user_account
          WHERE user_id = challenge.user_id AND status = 'ACTIVE' FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
        DELETE FROM public.product_user_session WHERE user_id = account.user_id AND expires_at <= now();
        IF (SELECT count(*) FROM public.product_user_session WHERE user_id = account.user_id) >= 32 THEN
            RAISE EXCEPTION 'WECHAT_LOGIN_THROTTLED';
        END IF;
        expiry := now() + CASE WHEN keep_session THEN interval '168 hours' ELSE interval '8 hours' END;
        INSERT INTO public.product_user_session (token_hash, user_id, expires_at, local_wechat_issued_at, local_wechat_remember, staging_official_wechat)
          VALUES (body->>'tokenHash', account.user_id, expiry, now(), keep_session, true);
        DELETE FROM public.staging_wechat_login WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'confirmed', 'user', jsonb_build_object(
            'userId', account.user_id, 'loginName', account.login_name, 'displayName', account.display_name),
            'expiresAtEpochSeconds', floor(extract(epoch FROM expiry))::bigint);
    END IF;
    IF operation = 'scan' THEN
        IF challenge.mobile_hash IS NOT NULL THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
        UPDATE public.staging_wechat_login SET mobile_hash = body->>'browser', oauth_hash = body->>'oauth'
          WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'scanned');
    END IF;
    IF challenge.mobile_hash IS NULL OR challenge.mobile_hash IS DISTINCT FROM body->>'browser'
        OR challenge.completed THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
    IF operation = 'exchange' THEN
        IF challenge.oauth_hash IS NULL OR challenge.oauth_hash IS DISTINCT FROM body->>'oauth' THEN
            RAISE EXCEPTION 'WECHAT_LOGIN_SESSION';
        END IF;
        UPDATE public.staging_wechat_login SET oauth_hash = NULL WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'exchanging');
    END IF;
    IF operation = 'identity' THEN
        IF challenge.app_id IS NOT NULL OR challenge.oauth_hash IS NOT NULL
            OR body->>'appId' IS DISTINCT FROM 'wx0000000000000002' THEN
            RAISE EXCEPTION 'WECHAT_LOGIN_SESSION';
        END IF;
        owner := public.product_wechat_identity(body->>'appId', body->>'openId', body->>'unionId');
        UPDATE public.staging_wechat_login
          SET app_id = body->>'appId', open_id = body->>'openId', union_id = body->>'unionId', user_id = owner
          WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'scanned');
    END IF;
    IF challenge.app_id IS NULL THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
    IF operation = 'follow-status' THEN
        RETURN jsonb_build_object('appId', challenge.app_id, 'openId', challenge.open_id, 'unionId', challenge.union_id);
    END IF;
    IF operation = 'confirm' THEN
        -- First-time confirmations for the same identity reuse one product account.
        PERFORM pg_advisory_xact_lock(108, hashtext(challenge.app_id || ':' || challenge.open_id));
        IF challenge.union_id IS NOT NULL THEN
            PERFORM pg_advisory_xact_lock(109, hashtext(challenge.union_id));
        END IF;
        owner := public.product_wechat_identity(challenge.app_id, challenge.open_id, challenge.union_id);
        IF owner IS NULL THEN
            IF COALESCE(body->>'loginName', '') !~ '^wx-official-[a-f0-9]{20}$'
               OR COALESCE(body->>'passwordHash', '') !~ '^scrypt:16384:8:1:[0-9a-f]{32}:[0-9a-f]{128}$' THEN
                RAISE EXCEPTION 'WECHAT_LOGIN_INPUT';
            END IF;
            INSERT INTO public.product_user_account(login_name, display_name, status, password_hash)
              VALUES (body->>'loginName', '微信用户', 'ACTIVE', body->>'passwordHash')
              RETURNING user_id INTO owner;
        END IF;
        PERFORM public.product_wechat_identity(challenge.app_id, challenge.open_id, challenge.union_id, owner);
        UPDATE public.staging_wechat_login SET completed = true, user_id = owner WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'confirmed');
    END IF;
    RAISE EXCEPTION 'WECHAT_LOGIN_INPUT';
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT';
END;
$$;

CREATE OR REPLACE FUNCTION public.staging_wechat_desktop_session(current_hash text, next_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE found_session record;
BEGIN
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
$$;

INSERT INTO public.schema_migration(version) VALUES ('000109_staging_wechat_optional_follow');
COMMIT;
