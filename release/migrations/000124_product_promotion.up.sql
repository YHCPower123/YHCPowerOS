BEGIN;

ALTER TABLE public.payment_settings
    ADD COLUMN promotion_rate_bps integer CHECK (promotion_rate_bps BETWEEN 0 AND 10000),
    ADD COLUMN promotion_wait_days integer CHECK (promotion_wait_days BETWEEN 0 AND 365);

CREATE TABLE public.product_referral_invite (
    referrer_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id),
    code uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()
);
CREATE TABLE public.product_invited_registration (
    challenge_id text PRIMARY KEY REFERENCES public.staging_wechat_login(id) ON DELETE CASCADE,
    referrer_id uuid NOT NULL REFERENCES public.product_referral_invite(referrer_id)
);
CREATE TABLE public.product_referral_binding (
    referred_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id),
    referrer_id uuid NOT NULL REFERENCES public.product_referral_invite(referrer_id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (referred_id <> referrer_id)
);
CREATE INDEX product_referral_binding_by_referrer ON public.product_referral_binding(referrer_id);

CREATE TABLE public.product_promotion_credit (
    order_id uuid PRIMARY KEY REFERENCES public.product_payment_order(order_id),
    referrer_id uuid NOT NULL REFERENCES public.product_referral_invite(referrer_id),
    basis_fen integer NOT NULL CHECK (basis_fen > 0),
    rate_bps integer NOT NULL CHECK (rate_bps BETWEEN 1 AND 10000),
    amount_fen integer NOT NULL CHECK (amount_fen > 0 AND amount_fen <= basis_fen),
    available_at timestamptz NOT NULL
);
CREATE INDEX product_promotion_credit_by_referrer ON public.product_promotion_credit(referrer_id, available_at, order_id);

CREATE TABLE public.product_promotion_withdrawal (
    request_id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
    amount_fen integer NOT NULL CHECK (amount_fen > 0),
    state text NOT NULL DEFAULT 'SUBMITTED' CHECK (state IN ('SUBMITTED', 'PAID', 'REJECTED')),
    created_at timestamptz NOT NULL DEFAULT now(),
    reviewed_at timestamptz,
    reviewed_by uuid,
    review_note text,
    receipt text UNIQUE,
    CHECK ((state='SUBMITTED' AND reviewed_at IS NULL AND reviewed_by IS NULL AND review_note IS NULL)
        OR (state<>'SUBMITTED' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL AND review_note IS NOT NULL)),
    CHECK ((state='PAID') = (receipt IS NOT NULL))
);
CREATE INDEX product_promotion_withdrawal_by_user ON public.product_promotion_withdrawal(user_id,created_at DESC);
ALTER TABLE public.product_promotion_withdrawal OWNER TO yhcpower_app;
REVOKE ALL ON public.product_promotion_withdrawal FROM PUBLIC;
GRANT SELECT, INSERT ON public.product_promotion_withdrawal TO yhcpower_runtime;
GRANT UPDATE (state, reviewed_at, reviewed_by, review_note, receipt) ON public.product_promotion_withdrawal TO yhcpower_runtime;

CREATE TABLE public.product_promotion_spend (
    purchase_id uuid NOT NULL REFERENCES public.product_payment_order(order_id),
    credit_id uuid NOT NULL REFERENCES public.product_promotion_credit(order_id),
    amount_fen integer NOT NULL CHECK (amount_fen > 0),
    PRIMARY KEY (purchase_id, credit_id)
);
CREATE INDEX product_promotion_spend_by_credit ON public.product_promotion_spend(credit_id);
ALTER TABLE public.product_promotion_spend OWNER TO yhcpower_app;
REVOKE ALL ON public.product_promotion_spend FROM PUBLIC;
GRANT SELECT, INSERT ON public.product_promotion_spend TO yhcpower_runtime;

ALTER TABLE public.product_referral_invite OWNER TO yhcpower_app;
ALTER TABLE public.product_invited_registration OWNER TO yhcpower_app;
ALTER TABLE public.product_referral_binding OWNER TO yhcpower_app;
ALTER TABLE public.product_promotion_credit OWNER TO yhcpower_app;
REVOKE ALL ON public.product_referral_invite, public.product_invited_registration,
    public.product_referral_binding, public.product_promotion_credit FROM PUBLIC;
GRANT SELECT, INSERT ON public.product_referral_invite, public.product_invited_registration,
    public.product_promotion_credit TO yhcpower_runtime;
GRANT SELECT ON public.product_referral_binding TO yhcpower_runtime;

CREATE FUNCTION public.product_phone_verified(owner_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.staging_wechat_phone phone JOIN public.product_user_account account USING (user_id)
        WHERE phone.user_id=owner_id AND account.status='ACTIVE'
    )
$$;
ALTER FUNCTION public.product_phone_verified(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_phone_verified(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_phone_verified(uuid) TO yhcpower_runtime;

CREATE FUNCTION public.product_record_verified_phone(owner_id uuid, phone_number text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF coalesce(phone_number, '') !~ '^1[3-9][0-9]{9}$' THEN RETURN false; END IF;
    PERFORM 1 FROM public.product_user_account WHERE user_id=owner_id AND status='ACTIVE' FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO public.staging_wechat_phone(user_id,phone) VALUES(owner_id,phone_number)
    ON CONFLICT (user_id) DO NOTHING;
    RETURN EXISTS (SELECT 1 FROM public.staging_wechat_phone WHERE user_id=owner_id AND phone=phone_number);
EXCEPTION WHEN unique_violation THEN RETURN false;
END;
$$;
ALTER FUNCTION public.product_record_verified_phone(uuid,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_record_verified_phone(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_record_verified_phone(uuid,text) TO yhcpower_runtime;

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
            INSERT INTO public.product_referral_binding(referred_id, referrer_id)
            SELECT owner, referrer_id FROM public.product_invited_registration WHERE challenge_id=challenge.id
            ON CONFLICT (referred_id) DO NOTHING;
        END IF;
        PERFORM public.product_wechat_identity(challenge.app_id, challenge.open_id, challenge.union_id, owner);
        UPDATE public.staging_wechat_login SET completed = true, user_id = owner WHERE id = challenge.id;
        RETURN jsonb_build_object('state', 'confirmed');
    END IF;
    RAISE EXCEPTION 'WECHAT_LOGIN_INPUT';
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT';
END;
$$;

INSERT INTO public.schema_migration(version) VALUES ('000124_product_promotion');
COMMIT;
