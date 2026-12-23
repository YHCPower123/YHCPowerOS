BEGIN;
SET LOCAL ROLE yhcpower_runtime;
DO $$
DECLARE
    first_ticket jsonb := jsonb_build_object(
        'id', md5(random()::text), 'proof', 'desktop', 'browser', 'browser', 'oauth', 'oauth',
        'tokenHash', md5(random()::text) || md5(random()::text), 'remember', true,
        'appId', 'wx0000000000000002', 'openId', 'synthetic-' || md5(random()::text),
        'loginName', 'wx-official-' || left(md5(random()::text), 20),
        'passwordHash', 'scrypt:16384:8:1:' || repeat('a',32) || ':' || repeat('a',128));
    second_ticket jsonb := first_ticket || jsonb_build_object('id', md5(random()::text), 'remember', false,
        'tokenHash', md5(random()::text) || md5(random()::text));
    replacement text := md5(random()::text) || md5(random()::text);
    first_user text;
    second_user text;
    resumed jsonb;
BEGIN
    PERFORM public.staging_wechat_login_action('start', first_ticket);
    PERFORM public.staging_wechat_login_action('scan', first_ticket);
    BEGIN
        PERFORM public.staging_wechat_login_action('confirm', first_ticket);
        RAISE EXCEPTION 'Unverified login was accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'WECHAT_LOGIN_SESSION' THEN RAISE; END IF;
    END;
    PERFORM public.staging_wechat_login_action('exchange', first_ticket);
    PERFORM public.staging_wechat_login_action('identity', first_ticket);
    PERFORM public.staging_wechat_login_action('confirm', first_ticket);
    first_user := public.staging_wechat_login_action('poll', first_ticket)#>>'{user,userId}';
    IF first_user IS NULL OR public.staging_wechat_login_action('poll', first_ticket)->>'state' <> 'expired' THEN
        RAISE EXCEPTION 'Desktop session delivery did not consume the challenge';
    END IF;
    resumed := public.staging_wechat_desktop_session(first_ticket->>'tokenHash', replacement);
    IF resumed->>'userId' IS DISTINCT FROM first_user
       OR resumed->>'wechatOpenId' IS DISTINCT FROM first_ticket->>'openId'
       OR (resumed->>'expiresAtEpochSeconds')::bigint - (resumed->>'issuedAtEpochSeconds')::bigint <> 604800
       OR public.staging_wechat_desktop_session(first_ticket->>'tokenHash', NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'Official desktop session did not rotate for 7 days';
    END IF;
    PERFORM public.staging_wechat_login_action('start', second_ticket);
    PERFORM public.staging_wechat_login_action('scan', second_ticket);
    PERFORM public.staging_wechat_login_action('exchange', second_ticket);
    PERFORM public.staging_wechat_login_action('identity', second_ticket);
    PERFORM public.staging_wechat_login_action('confirm', second_ticket);
    second_user := public.staging_wechat_login_action('poll', second_ticket)#>>'{user,userId}';
    IF second_user IS DISTINCT FROM first_user THEN RAISE EXCEPTION 'Returning scan changed account'; END IF;
    IF public.staging_wechat_desktop_session(second_ticket->>'tokenHash', replacement) IS NOT NULL THEN
        RAISE EXCEPTION 'An unremembered session was renewed';
    END IF;
END;
$$;
ROLLBACK;
SELECT 'STAGING_OPTIONAL_FOLLOW_LOGIN_TRANSACTION_PASS';
