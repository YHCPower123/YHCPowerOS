BEGIN;
SET LOCAL ROLE yhcpower_runtime;
DO $$
DECLARE
    first_ticket jsonb := jsonb_build_object('id', md5(random()::text), 'proof', 'synthetic-desktop',
        'browser', 'synthetic-browser', 'oauth', 'synthetic-oauth', 'phone', '19900000000',
        'smsId', md5(random()::text), 'tokenHash', encode(sha256(convert_to(random()::text, 'UTF8')), 'hex'), 'remember', true,
        'appId', 'wx0000000000000002', 'openId', 'synthetic-' || md5(random()::text),
        'loginName', 'wx-official-' || left(md5(random()::text), 20),
        'passwordHash', 'scrypt:16384:8:1:' || repeat('a',32) || ':' || repeat('a',128));
    second_ticket jsonb := first_ticket || jsonb_build_object('id', md5(random()::text),
        'tokenHash', encode(sha256(convert_to(random()::text, 'UTF8')), 'hex'));
    first_user text;
    second_user text;
BEGIN
    PERFORM public.staging_wechat_login_action('start', first_ticket);
    PERFORM public.staging_wechat_login_action('scan', first_ticket);
    PERFORM public.staging_wechat_login_action('exchange', first_ticket);
    IF public.staging_wechat_login_action('identity', first_ticket)->>'state' <> 'bind' THEN
        RAISE EXCEPTION 'First scan did not request binding';
    END IF;
    PERFORM public.staging_wechat_login_action('send', first_ticket);
    IF public.staging_wechat_login_action('verify', first_ticket)->>'smsId' <> first_ticket->>'smsId' THEN
        RAISE EXCEPTION 'SMS receipt did not correlate';
    END IF;
    PERFORM public.staging_wechat_login_action('bind', first_ticket);
    first_user := public.staging_wechat_login_action('poll', first_ticket)#>>'{user,userId}';
    IF first_user IS NULL OR public.staging_wechat_login_action('poll', first_ticket)->>'state' <> 'expired' THEN
        RAISE EXCEPTION 'Desktop session delivery did not consume the challenge';
    END IF;
    IF public.staging_wechat_desktop_session(first_ticket->>'tokenHash', NULL)->>'userId' IS DISTINCT FROM first_user THEN
        RAISE EXCEPTION 'Official desktop session is not recognized';
    END IF;
    PERFORM public.staging_wechat_login_action('start', second_ticket);
    PERFORM public.staging_wechat_login_action('scan', second_ticket);
    PERFORM public.staging_wechat_login_action('exchange', second_ticket);
    IF public.staging_wechat_login_action('identity', second_ticket)->>'state' <> 'bound' THEN
        RAISE EXCEPTION 'Returning scan did not recognize existing account';
    END IF;
    PERFORM public.staging_wechat_login_action('confirm', second_ticket);
    second_user := public.staging_wechat_login_action('poll', second_ticket)#>>'{user,userId}';
    IF second_user IS DISTINCT FROM first_user THEN RAISE EXCEPTION 'Returning scan changed account'; END IF;
END;
$$;
ROLLBACK;
SELECT 'STAGING_SYNTHETIC_LOGIN_TRANSACTION_PASS';
