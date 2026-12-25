BEGIN;

ALTER TABLE public.staging_wechat_login
    ADD COLUMN follow_requested_at timestamptz,
    ADD COLUMN follow_checked_at timestamptz,
    ADD COLUMN follow_message_id text UNIQUE,
    ADD COLUMN follow_browser_hash text,
    ADD COLUMN follow_oauth_hash text,
    ADD COLUMN follow_identity_verified boolean NOT NULL DEFAULT false;

CREATE FUNCTION public.staging_wechat_follow_action(operation text, body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    challenge public.staging_wechat_login%ROWTYPE;
    sms public.staging_wechat_sms_attempt%ROWTYPE;
    phone_number text := body->>'phone';
    browser_hash text := body->>'browser';
    result jsonb;
    owner uuid;
    request_epoch bigint;
    verified_union_id text := body->>'unionId';
BEGIN
    IF COALESCE(body->>'id', '') !~ '^[a-f0-9]{32}$' THEN RAISE EXCEPTION 'WECHAT_LOGIN_INPUT'; END IF;
    IF operation IN ('message-scan', 'message-exchange', 'message-identity', 'message-status', 'message-confirm') THEN
        SELECT * INTO challenge FROM public.staging_wechat_login WHERE follow_message_id = body->>'id' FOR UPDATE;
    ELSE
        SELECT * INTO challenge FROM public.staging_wechat_login WHERE id = body->>'id' FOR UPDATE;
    END IF;
    IF NOT FOUND OR challenge.expires_at <= clock_timestamp() THEN
        RETURN jsonb_build_object('state', 'expired');
    END IF;
    IF challenge.completed OR challenge.app_id IS NULL OR challenge.open_id IS NULL THEN
        RAISE EXCEPTION 'WECHAT_LOGIN_SESSION';
    END IF;

    IF operation IN ('follow-message-check', 'follow-message-claim') THEN
        IF challenge.desktop_hash IS DISTINCT FROM body->>'proof' THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
        IF challenge.follow_requested_at IS NULL OR challenge.follow_message_id IS NOT NULL THEN
            RETURN jsonb_build_object('state', 'idle');
        END IF;
        request_epoch := floor(extract(epoch FROM challenge.follow_requested_at))::bigint;
        IF operation = 'follow-message-check' THEN
            IF challenge.follow_checked_at > clock_timestamp() - interval '7 seconds' THEN
                RETURN jsonb_build_object('state', 'idle');
            END IF;
            UPDATE public.staging_wechat_login SET follow_checked_at = clock_timestamp() WHERE id = challenge.id;
            RETURN jsonb_build_object('state', 'checking', 'appId', challenge.app_id, 'openId', challenge.open_id,
                                      'requestedAt', request_epoch);
        END IF;
        IF COALESCE(body->>'messageId', '') !~ '^[a-f0-9]{32}$'
            OR COALESCE(body->>'subscribedAt', '') !~ '^[0-9]{1,12}$' THEN
            RAISE EXCEPTION 'WECHAT_LOGIN_INPUT';
        END IF;
        IF (body->>'subscribedAt')::bigint < request_epoch
           OR abs(extract(epoch FROM clock_timestamp()) - (body->>'subscribedAt')::bigint) >= 60 THEN
            RETURN jsonb_build_object('state', 'idle');
        END IF;
        UPDATE public.staging_wechat_login SET follow_message_id = body->>'messageId' WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'claimed');
    END IF;

    IF operation = 'message-scan' THEN
        UPDATE public.staging_wechat_login SET follow_browser_hash = browser_hash, follow_oauth_hash = body->>'oauth',
          follow_identity_verified = false
          WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'scanned');
    END IF;
    IF operation IN ('message-exchange', 'message-identity', 'message-status', 'message-confirm') THEN
        IF challenge.follow_browser_hash IS NULL OR challenge.follow_browser_hash IS DISTINCT FROM browser_hash THEN
            RAISE EXCEPTION 'WECHAT_LOGIN_SESSION';
        END IF;
        IF operation = 'message-exchange' THEN
            IF challenge.follow_oauth_hash IS NULL OR challenge.follow_oauth_hash IS DISTINCT FROM body->>'oauth' THEN
                RAISE EXCEPTION 'WECHAT_LOGIN_SESSION';
            END IF;
            UPDATE public.staging_wechat_login SET follow_oauth_hash = NULL WHERE id = challenge.id;
            RETURN jsonb_build_object('state', 'exchanging');
        END IF;
        IF operation = 'message-identity' THEN
            IF challenge.follow_oauth_hash IS NOT NULL OR challenge.app_id IS DISTINCT FROM body->>'appId'
                OR challenge.open_id IS DISTINCT FROM body->>'openId' THEN
                RAISE EXCEPTION 'WECHAT_LOGIN_SESSION';
            END IF;
            IF challenge.union_id IS NOT NULL AND verified_union_id IS NOT NULL
                AND challenge.union_id <> verified_union_id THEN RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT'; END IF;
            UPDATE public.staging_wechat_login SET follow_identity_verified = true,
                union_id = COALESCE(union_id, verified_union_id) WHERE id = challenge.id;
            RETURN jsonb_build_object('state', 'verified');
        END IF;
        IF NOT challenge.follow_identity_verified THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
        IF operation = 'message-status' THEN
            RETURN jsonb_build_object('appId', challenge.app_id, 'openId', challenge.open_id);
        END IF;
    ELSIF challenge.mobile_hash IS NULL OR challenge.mobile_hash IS DISTINCT FROM browser_hash THEN
        RAISE EXCEPTION 'WECHAT_LOGIN_SESSION';
    END IF;
    IF operation IN ('confirm-followed', 'message-confirm') THEN
        IF challenge.union_id IS NOT NULL AND verified_union_id IS NOT NULL
            AND challenge.union_id <> verified_union_id THEN RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT'; END IF;
        IF challenge.union_id IS NULL AND verified_union_id IS NOT NULL THEN
            UPDATE public.staging_wechat_login SET union_id = verified_union_id WHERE id = challenge.id;
        END IF;
        RETURN public.staging_wechat_login_action('confirm',
          body || jsonb_build_object('id', challenge.id, 'browser', challenge.mobile_hash));
    END IF;
    IF operation = 'follow-message-begin' THEN
        UPDATE public.staging_wechat_login SET follow_requested_at = COALESCE(follow_requested_at, clock_timestamp())
          WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'following');
    END IF;
    IF operation NOT IN ('phone-send', 'phone-verify', 'phone-bind') OR COALESCE(phone_number, '') !~ '^1[3-9][0-9]{9}$' THEN
        RAISE EXCEPTION 'WECHAT_LOGIN_INPUT';
    END IF;
    IF operation = 'phone-send' THEN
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
    IF NOT FOUND OR sms.phone IS DISTINCT FROM phone_number OR sms.open_id IS DISTINCT FROM challenge.open_id
       OR sms.sent_at <= now() - interval '5 minutes' THEN
        RAISE EXCEPTION 'WECHAT_LOGIN_SMS_EXPIRED';
    END IF;
    IF operation = 'phone-verify' THEN
        IF challenge.attempts >= 5 THEN RAISE EXCEPTION 'WECHAT_LOGIN_THROTTLED'; END IF;
        UPDATE public.staging_wechat_login SET attempts = attempts + 1 WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'verifying', 'smsId', sms.id);
    END IF;
    IF sms.id IS DISTINCT FROM body->>'smsId' OR challenge.attempts = 0 THEN
        RAISE EXCEPTION 'WECHAT_LOGIN_SMS_EXPIRED';
    END IF;
    result := public.staging_wechat_login_action('confirm', body);
    SELECT user_id INTO owner FROM public.staging_wechat_login WHERE id = challenge.id;
    IF EXISTS (SELECT 1 FROM public.staging_wechat_phone
               WHERE (phone = phone_number AND user_id <> owner) OR (user_id = owner AND phone <> phone_number)) THEN
        RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT';
    END IF;
    INSERT INTO public.staging_wechat_phone(user_id, phone) VALUES (owner, phone_number) ON CONFLICT (user_id) DO NOTHING;
    RETURN result;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT';
END;
$$;

ALTER FUNCTION public.staging_wechat_follow_action(text, jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.staging_wechat_follow_action(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.staging_wechat_follow_action(text, jsonb) TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000110_staging_wechat_follow_message');
COMMIT;
