BEGIN;

CREATE TABLE public.staging_wechat_login (
    id text PRIMARY KEY,
    desktop_hash text NOT NULL,
    expires_at timestamptz NOT NULL,
    mobile_hash text,
    oauth_hash text,
    app_id text,
    open_id text,
    union_id text,
    user_id uuid REFERENCES public.product_user_account(user_id),
    completed boolean NOT NULL DEFAULT false,
    sms_id text,
    attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX staging_wechat_login_expiry ON public.staging_wechat_login(expires_at);

CREATE TABLE public.staging_wechat_phone (
    user_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id),
    phone text UNIQUE NOT NULL CHECK (phone ~ '^1[3-9][0-9]{9}$'),
    verified_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.staging_wechat_sms_attempt (
    id text PRIMARY KEY,
    phone text NOT NULL,
    open_id text NOT NULL,
    sent_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.staging_wechat_login OWNER TO yhcpower_app;
ALTER TABLE public.staging_wechat_phone OWNER TO yhcpower_app;
ALTER TABLE public.staging_wechat_sms_attempt OWNER TO yhcpower_app;
REVOKE ALL ON public.staging_wechat_login, public.staging_wechat_phone, public.staging_wechat_sms_attempt
  FROM PUBLIC, yhcpower_runtime;

CREATE FUNCTION public.staging_wechat_login_action(operation text, body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    challenge public.staging_wechat_login%ROWTYPE;
    account public.product_user_account%ROWTYPE;
    sms public.staging_wechat_sms_attempt%ROWTYPE;
    owner uuid;
    expiry timestamptz;
    keep_session boolean := COALESCE(body->'remember' = 'true'::jsonb, false);
    phone_number text := body->>'phone';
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
        INSERT INTO public.product_user_session (token_hash, user_id, expires_at, local_wechat_issued_at, local_wechat_remember)
          VALUES (body->>'tokenHash', account.user_id, expiry, now(), keep_session);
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
        IF challenge.app_id IS NOT NULL OR challenge.oauth_hash IS NOT NULL THEN
            RAISE EXCEPTION 'WECHAT_LOGIN_SESSION';
        END IF;
        owner := public.product_wechat_identity(body->>'appId', body->>'openId', body->>'unionId');
        UPDATE public.staging_wechat_login
          SET app_id = body->>'appId', open_id = body->>'openId', union_id = body->>'unionId', user_id = owner
          WHERE id = challenge.id;
        RETURN jsonb_build_object('state', CASE WHEN EXISTS (
          SELECT 1 FROM public.staging_wechat_phone WHERE user_id = owner
        ) THEN 'bound' ELSE 'bind' END);
    END IF;
    IF challenge.app_id IS NULL THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
    IF operation = 'confirm' THEN
        IF NOT EXISTS (SELECT 1 FROM public.staging_wechat_phone WHERE user_id = challenge.user_id) THEN
            RAISE EXCEPTION 'WECHAT_LOGIN_SESSION';
        END IF;
        PERFORM public.product_wechat_identity(challenge.app_id, challenge.open_id, challenge.union_id, challenge.user_id);
        UPDATE public.staging_wechat_login SET completed = true WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'confirmed');
    END IF;
    IF operation = 'send' THEN
        IF EXISTS (SELECT 1 FROM public.staging_wechat_phone WHERE user_id = challenge.user_id)
            OR COALESCE(phone_number, '') !~ '^1[3-9][0-9]{9}$' THEN RAISE EXCEPTION 'WECHAT_LOGIN_INPUT'; END IF;
        PERFORM pg_advisory_xact_lock(108, 1);
        DELETE FROM public.staging_wechat_sms_attempt WHERE sent_at <= now() - interval '24 hours';
        IF EXISTS (SELECT 1 FROM public.staging_wechat_sms_attempt WHERE
                   (phone = phone_number OR open_id = challenge.open_id) AND sent_at > now() - interval '60 seconds')
           OR (SELECT count(*) FROM public.staging_wechat_sms_attempt WHERE phone = phone_number OR open_id = challenge.open_id) >= 5
           OR (SELECT count(*) FROM public.staging_wechat_sms_attempt) >= 100 THEN
            RAISE EXCEPTION 'WECHAT_LOGIN_THROTTLED';
        END IF;
        INSERT INTO public.staging_wechat_sms_attempt(id, phone, open_id) VALUES (body->>'smsId', phone_number, challenge.open_id);
        UPDATE public.staging_wechat_login SET sms_id = body->>'smsId', attempts = 0 WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'reserved');
    END IF;
    SELECT * INTO sms FROM public.staging_wechat_sms_attempt WHERE id = challenge.sms_id;
    IF NOT FOUND OR sms.phone IS DISTINCT FROM phone_number OR sms.sent_at <= now() - interval '5 minutes' THEN
        RAISE EXCEPTION 'WECHAT_LOGIN_SMS_EXPIRED';
    END IF;
    IF operation = 'verify' THEN
        IF challenge.attempts >= 5 THEN RAISE EXCEPTION 'WECHAT_LOGIN_THROTTLED'; END IF;
        UPDATE public.staging_wechat_login SET attempts = attempts + 1 WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'verifying', 'smsId', sms.id);
    END IF;
    IF operation = 'bind' THEN
        IF sms.id IS DISTINCT FROM body->>'smsId' THEN RAISE EXCEPTION 'WECHAT_LOGIN_SMS_EXPIRED'; END IF;
        -- Serialize bindings for the same verified WeChat identity across different QR challenges.
        PERFORM pg_advisory_xact_lock(108, hashtext(COALESCE(challenge.union_id, challenge.app_id || ':' || challenge.open_id)));
        owner := public.product_wechat_identity(challenge.app_id, challenge.open_id, challenge.union_id);
        IF owner IS NULL THEN
            IF COALESCE(body->>'loginName', '') !~ '^wx-official-[a-f0-9]{20}$'
               OR COALESCE(body->>'passwordHash', '') !~ '^scrypt:16384:8:1:[0-9a-f]{32}:[0-9a-f]{128}$' THEN
                RAISE EXCEPTION 'WECHAT_LOGIN_INPUT';
            END IF;
            INSERT INTO public.product_user_account(login_name, display_name, status, password_hash)
              VALUES (body->>'loginName', '微信用户 ' || right(phone_number, 4), 'ACTIVE', body->>'passwordHash')
              RETURNING user_id INTO owner;
        END IF;
        IF EXISTS (SELECT 1 FROM public.staging_wechat_phone WHERE
                   (phone = phone_number AND user_id <> owner) OR (user_id = owner AND phone <> phone_number)) THEN
            RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT';
        END IF;
        PERFORM public.product_wechat_identity(challenge.app_id, challenge.open_id, challenge.union_id, owner);
        INSERT INTO public.staging_wechat_phone(user_id, phone) VALUES (owner, phone_number) ON CONFLICT (user_id) DO NOTHING;
        UPDATE public.staging_wechat_login SET completed = true, user_id = owner WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'confirmed');
    END IF;
    RAISE EXCEPTION 'WECHAT_LOGIN_INPUT';
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT';
END;
$$;

CREATE FUNCTION public.staging_wechat_desktop_session(current_hash text, next_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE found_session record;
BEGIN
    IF next_hash IS NOT NULL THEN
        UPDATE public.product_user_session s
          SET token_hash = next_hash, local_wechat_issued_at = now(), expires_at = now() + interval '168 hours'
          WHERE s.token_hash = current_hash AND s.expires_at > now() AND s.local_wechat_remember
            AND EXISTS (SELECT 1 FROM public.staging_wechat_phone w JOIN public.product_user_account u USING (user_id)
                        WHERE w.user_id = s.user_id AND u.status = 'ACTIVE');
        IF NOT FOUND THEN RETURN NULL; END IF;
    END IF;
    SELECT u.user_id, u.login_name, u.display_name, s.expires_at, s.local_wechat_issued_at INTO found_session
      FROM public.product_user_session s JOIN public.product_user_account u USING (user_id)
      JOIN public.staging_wechat_phone w USING (user_id)
      WHERE s.token_hash = COALESCE(next_hash, current_hash) AND s.expires_at > now()
        AND s.local_wechat_issued_at <= now() AND u.status = 'ACTIVE';
    IF NOT FOUND THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('userId', found_session.user_id, 'loginName', found_session.login_name,
      'displayName', found_session.display_name, 'expiresAt', found_session.expires_at,
      'expiresAtEpochSeconds', floor(extract(epoch FROM found_session.expires_at))::bigint,
      'issuedAtEpochSeconds', floor(extract(epoch FROM found_session.local_wechat_issued_at))::bigint);
END;
$$;

ALTER FUNCTION public.staging_wechat_login_action(text, jsonb) OWNER TO yhcpower_app;
ALTER FUNCTION public.staging_wechat_desktop_session(text, text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.staging_wechat_login_action(text, jsonb), public.staging_wechat_desktop_session(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.staging_wechat_login_action(text, jsonb), public.staging_wechat_desktop_session(text, text) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000108_staging_wechat_login');
COMMIT;
