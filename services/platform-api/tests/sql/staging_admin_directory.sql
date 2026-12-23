-- Local synthetic database only. The normal staging reader must never accept an
-- official-account ticket as a mini-program desktop session.
BEGIN;
SET LOCAL ROLE yhcpower_runtime;
DO $case$
DECLARE
    request jsonb := jsonb_build_object('id','ad3c15a0'||repeat('2',24),
        'browser','synthetic-phone','oauth','synthetic-code','proof','synthetic-monitor',
        'appId','wx0000000000000002','openId','synthetic-platform-admin',
        'remember',false,'loginName','wx-official-'||repeat('3',20),
        'passwordHash','scrypt:16384:8:1:'||repeat('a',32)||':'||repeat('a',128));
    ref text := 'admin-v1:'||repeat('8',64);
    digest text := encode(sha256(convert_to('stage-admin-store:'||ref,'UTF8')),'hex');
    who text;
    found_user jsonb;
BEGIN
    request := request || jsonb_build_object('tokenHash', digest);
    PERFORM public.staging_wechat_login_action('start',request);
    ASSERT public.staging_wechat_login_action('poll',request)->>'state'='waiting';
    PERFORM public.staging_wechat_login_action('scan',request);
    PERFORM public.staging_wechat_login_action('exchange',request);
    PERFORM public.staging_wechat_login_action('identity',request);
    ASSERT public.staging_wechat_login_action('poll',request)->>'state'='scanned';
    PERFORM public.staging_wechat_login_action('confirm',request);
    who := public.staging_wechat_login_action('poll',request)#>>'{user,userId}';
    ASSERT who IS NOT NULL;
    ASSERT public.staging_wechat_login_action('poll',request)->>'state'='expired';
    RAISE NOTICE 'Synthetic administrator explicit confirmation and single consumption OK';
    ASSERT public.staging_wechat_desktop_session(digest,NULL) IS NULL,'product accepted official ticket';
    ASSERT public.staging_wechat_desktop_session(ref,repeat('c',64)) IS NULL,'admin refresh forbidden';
    ASSERT public.staging_wechat_desktop_session('admin-v1:'||digest,NULL) IS NULL,'stored hash is not a read proof';
    found_user := public.staging_wechat_desktop_session(ref,NULL);
    ASSERT (found_user->>'userId') IS NOT DISTINCT FROM who, 'confirmed admin read rejected';
    ASSERT (found_user->>'wechatOpenId')='synthetic-platform-admin';
    ASSERT (found_user->>'wechatAppId')=request->>'appId';
    ASSERT (found_user->>'expiresAt')::timestamptz=now()+interval '8 hours';
    ASSERT public.staging_wechat_desktop_session(ref,NULL)=found_user,'reload lost session';
    ASSERT public.product_mini_entry('mini-session',jsonb_build_object('proof',digest))='{}'::jsonb;
    RAISE NOTICE 'Admin read, reload, product separation, no renewal OK';
END;
$case$;
RESET ROLE;
DO $deny$
DECLARE
    ref text := 'admin-v1:'||repeat('8',64);
    digest text := encode(sha256(convert_to('stage-admin-store:'||ref,'UTF8')),'hex');
BEGIN
    UPDATE public.product_user_session SET expires_at=now()-interval '1 second',local_wechat_issued_at=now()-interval '9 hours' WHERE token_hash=digest;
    ASSERT public.staging_wechat_desktop_session(ref,NULL) IS NULL;
    UPDATE public.product_user_session SET expires_at=now()+interval '8 hours',local_wechat_issued_at=now(),mini_desktop=true WHERE token_hash=digest;
    ASSERT public.staging_wechat_desktop_session(ref,NULL) IS NULL;
    UPDATE public.product_user_session SET mini_desktop=false,local_wechat_remember=true WHERE token_hash=digest;
    ASSERT public.staging_wechat_desktop_session(ref,NULL) IS NULL;
    DELETE FROM public.product_user_session WHERE token_hash=digest;
    ASSERT public.staging_wechat_desktop_session(ref,NULL) IS NULL;
    RAISE NOTICE 'Expired, wrong client, remembered and deleted admin sessions rejected';
END;
$deny$;
ROLLBACK;
