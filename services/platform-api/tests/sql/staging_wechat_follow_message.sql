BEGIN;
INSERT INTO public.product_user_account(user_id, login_name, display_name, password_hash, status)
VALUES ('cf8e781d-792a-4f6d-a591-f6010e961af8', 'wechat-follow-message-fixture', 'Follow fixture', 'fixture', 'ACTIVE');
SET LOCAL ROLE yhcpower_runtime;
DO $$
DECLARE
    ticket jsonb := jsonb_build_object(
        'id', md5(random()::text), 'proof', 'desktop', 'browser', 'original', 'oauth', 'original-state',
        'tokenHash', md5(random()::text) || md5(random()::text), 'remember', true,
        'appId', 'wx0000000000000002', 'openId', 'synthetic-' || md5(random()::text),
        'loginName', 'wx-official-' || left(md5(random()::text), 20),
        'passwordHash', 'scrypt:16384:8:1:' || repeat('a',32) || ':' || repeat('a',128));
    message_id text := md5(random()::text);
    mini_user constant uuid := 'cf8e781d-792a-4f6d-a591-f6010e961af8';
    mini_union text := 'follow-union-' || md5(random()::text);
    message_ticket jsonb := ticket || jsonb_build_object(
        'id', message_id, 'browser', 'message-browser', 'oauth', 'message-state', 'unionId', mini_union);
    sms_ticket jsonb := ticket || jsonb_build_object(
        'id', md5(random()::text), 'smsId', md5(random()::text),
        'phone', '199' || lpad(floor(random()*100000000)::text, 8, '0'),
        'tokenHash', md5(random()::text) || md5(random()::text));
    first_user text;
    second_user text;
    replacement text := md5(random()::text) || md5(random()::text);
    resumed jsonb;
BEGIN
    PERFORM public.product_wechat_identity('wx0000000000000001', 'follow-mini-' || md5(random()::text), mini_union, mini_user);
    PERFORM public.staging_wechat_login_action('start', ticket);
    PERFORM public.staging_wechat_login_action('scan', ticket);
    PERFORM public.staging_wechat_login_action('exchange', ticket);
    PERFORM public.staging_wechat_login_action('identity', ticket);
    PERFORM public.staging_wechat_follow_action('follow-message-begin', ticket);
    IF public.staging_wechat_follow_action('follow-message-check', ticket)->>'state' <> 'checking' THEN
        RAISE EXCEPTION 'Subscription check did not start';
    END IF;
    IF public.staging_wechat_follow_action('follow-message-check', ticket)->>'state' <> 'idle' THEN
        RAISE EXCEPTION 'Subscription check was not debounced';
    END IF;
    IF public.staging_wechat_follow_action('follow-message-claim', ticket || jsonb_build_object(
       'messageId', message_id, 'subscribedAt', floor(extract(epoch FROM clock_timestamp() - interval '61 seconds')))) ->>'state' <> 'idle' THEN
        RAISE EXCEPTION 'An old subscription was accepted';
    END IF;
    IF public.staging_wechat_follow_action('follow-message-claim', ticket || jsonb_build_object(
       'messageId', message_id, 'subscribedAt', floor(extract(epoch FROM clock_timestamp())))) ->>'state' <> 'claimed' THEN
        RAISE EXCEPTION 'A recent subscription was not accepted';
    END IF;
    IF public.staging_wechat_follow_action('follow-message-claim', ticket || jsonb_build_object(
       'messageId', message_id, 'subscribedAt', floor(extract(epoch FROM clock_timestamp())))) ->>'state' <> 'idle' THEN
        RAISE EXCEPTION 'A second message was claimed';
    END IF;
    IF public.staging_wechat_login_action('poll', ticket)->>'state' <> 'scanned' THEN
        RAISE EXCEPTION 'Following alone completed desktop login';
    END IF;
    PERFORM public.staging_wechat_follow_action('message-scan', message_ticket);
    BEGIN
        PERFORM public.staging_wechat_follow_action('message-exchange', message_ticket || '{"oauth":"wrong"}');
        RAISE EXCEPTION 'Wrong OAuth state was accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'WECHAT_LOGIN_SESSION' THEN RAISE; END IF;
    END;
    PERFORM public.staging_wechat_follow_action('message-exchange', message_ticket);
    BEGIN
        PERFORM public.staging_wechat_follow_action('message-identity', message_ticket || '{"openId":"wrong"}');
        RAISE EXCEPTION 'Different WeChat identity was accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'WECHAT_LOGIN_SESSION' THEN RAISE; END IF;
    END;
    PERFORM public.staging_wechat_follow_action('message-identity', message_ticket);
    PERFORM public.staging_wechat_follow_action('message-scan',
        message_ticket || '{"browser":"retry-browser","oauth":"retry-state"}');
    BEGIN
        PERFORM public.staging_wechat_follow_action('message-confirm', message_ticket);
        RAISE EXCEPTION 'A superseded message browser was accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'WECHAT_LOGIN_SESSION' THEN RAISE; END IF;
    END;
    message_ticket := message_ticket || '{"browser":"retry-browser","oauth":"retry-state"}';
    PERFORM public.staging_wechat_follow_action('message-exchange', message_ticket);
    PERFORM public.staging_wechat_follow_action('message-identity', message_ticket);
    BEGIN
        PERFORM public.staging_wechat_follow_action('message-confirm', message_ticket || '{"browser":"original"}');
        RAISE EXCEPTION 'Original browser proof was accepted for message confirmation';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'WECHAT_LOGIN_SESSION' THEN RAISE; END IF;
    END;
    PERFORM public.staging_wechat_follow_action('message-confirm', message_ticket);
    first_user := public.staging_wechat_login_action('poll', ticket)#>>'{user,userId}';
    IF first_user IS DISTINCT FROM mini_user::text OR public.staging_wechat_login_action('poll', ticket)->>'state' <> 'expired'
       OR public.staging_wechat_follow_action('message-confirm', message_ticket)->>'state' <> 'expired' THEN
        RAISE EXCEPTION 'Message confirmation did not deliver exactly one desktop session';
    END IF;
    resumed := public.staging_wechat_desktop_session(ticket->>'tokenHash', replacement);
    IF resumed->>'userId' IS DISTINCT FROM first_user
       OR (resumed->>'expiresAtEpochSeconds')::bigint - (resumed->>'issuedAtEpochSeconds')::bigint IS DISTINCT FROM 604800 THEN
        RAISE EXCEPTION 'Seven-day remembered login did not renew';
    END IF;

    PERFORM public.staging_wechat_login_action('start', sms_ticket);
    PERFORM public.staging_wechat_login_action('scan', sms_ticket);
    BEGIN
        PERFORM public.staging_wechat_follow_action('phone-send', sms_ticket);
        RAISE EXCEPTION 'SMS was requested before WeChat authorization';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'WECHAT_LOGIN_SESSION' THEN RAISE; END IF;
    END;
    PERFORM public.staging_wechat_login_action('exchange', sms_ticket);
    PERFORM public.staging_wechat_login_action('identity', sms_ticket);
    PERFORM public.staging_wechat_follow_action('phone-send', sms_ticket);
    BEGIN
        PERFORM public.staging_wechat_follow_action('phone-bind', sms_ticket);
        RAISE EXCEPTION 'Phone was bound before verifying';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'WECHAT_LOGIN_SMS_EXPIRED' THEN RAISE; END IF;
    END;
    IF public.staging_wechat_follow_action('phone-verify', sms_ticket)->>'smsId' IS DISTINCT FROM sms_ticket->>'smsId'
       OR public.staging_wechat_login_action('poll', sms_ticket)->>'state' <> 'scanned' THEN
        RAISE EXCEPTION 'Starting SMS verification completed desktop login';
    END IF;
    PERFORM public.staging_wechat_follow_action('phone-bind', sms_ticket);
    second_user := public.staging_wechat_login_action('poll', sms_ticket)#>>'{user,userId}';
    IF second_user IS DISTINCT FROM first_user THEN RAISE EXCEPTION 'Verified phone changed WeChat account'; END IF;
END;
$$;
ROLLBACK;
SELECT 'STAGING_WECHAT_FOLLOW_MESSAGE_TRANSACTION_PASS';
