BEGIN;

-- A promotion link opens the mini program. The referral is recorded only when this registration creates
-- the account, in the same transaction; existing accounts and withdrawn links register nothing.
CREATE FUNCTION public.product_mini_invited_register(operation text, body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    result jsonb;
    oid text := body->>'openId';
BEGIN
    IF operation IS DISTINCT FROM 'mini-invite-register' OR body->>'appId' IS DISTINCT FROM 'wx0000000000000001' THEN
        RAISE EXCEPTION 'WECHAT_LOGIN_SESSION';
    END IF;
    -- The same lock as product_mini_entry, so a repeated request cannot see a half-made registration.
    PERFORM pg_advisory_xact_lock(108, hashtext('wx0000000000000001:' || oid));
    IF EXISTS (SELECT 1 FROM public.product_mini_member WHERE open_id = oid) THEN
        RETURN public.product_mini_entry('mini-register-self', body - 'invite');
    END IF;
    result := public.product_mini_entry('mini-register-self', body - 'invite');
    INSERT INTO public.product_referral_binding(referred_id, referrer_id)
      SELECT member.user_id, invite.referrer_id
      FROM public.product_mini_member member, public.product_referral_invite invite
      WHERE member.open_id = oid AND invite.code = (body->>'invite')::uuid
        AND public.product_phone_verified(invite.referrer_id);
    RETURN result;
END;
$$;
ALTER FUNCTION public.product_mini_invited_register(text, jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_mini_invited_register(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_mini_invited_register(text, jsonb) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000139_mini_invite');
COMMIT;
