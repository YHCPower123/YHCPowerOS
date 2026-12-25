-- Dedicated temporary test database with 000136.
-- No platform or service-account identity is attached to this new member.
BEGIN;
DO $test$
DECLARE
    first_digest text := repeat('3',64);
    rotated text := repeat('4',64);
    browser_digest text := repeat('5',64);
    who jsonb := jsonb_build_object('appId','wx0000000000000001','openId','directory-test-only');
    scan jsonb := jsonb_build_object('id',repeat('9',32),'proof',repeat('6',64));
    member text;
    receipt jsonb;
BEGIN
    PERFORM public.product_mini_entry('mini-start',scan);
    ASSERT public.product_mini_entry('mini-identify',scan||who)->>'state'='register';
    PERFORM public.product_mini_entry('mini-register',scan||who||jsonb_build_object(
        'loginName','wx-mini-'||repeat('a',20),'displayName','目录隔离测试',
        'passwordHash','scrypt:16384:8:1:'||repeat('0',32)||':'||repeat('0',128)));
    member := public.product_mini_entry('mini-poll',scan||jsonb_build_object(
        'tokenHash', first_digest, 'remember',false))->'user'->>'userId';
    ASSERT member IS NOT NULL;
    receipt := NULLIF(public.product_mini_entry('mini-session',jsonb_build_object('proof',first_digest,'next',NULL)),'{}'::jsonb);
    ASSERT receipt->>'userId'=member,'directory rejected confirmed mini desktop';
    ASSERT (receipt->>'expiresAtEpochSeconds')::bigint-(receipt->>'issuedAtEpochSeconds')::bigint=28800;
    ASSERT NULLIF(public.product_mini_entry('mini-session',jsonb_build_object('proof',first_digest,'next',rotated)),'{}'::jsonb) IS NULL,'unsigned remember request';
    ASSERT NULLIF(public.product_mini_entry('mini-session',jsonb_build_object('proof',rotated,'next',NULL)),'{}'::jsonb) IS NULL;
    PERFORM public.product_mini_entry('mini-web',who||jsonb_build_object('tokenHash',browser_digest));
    ASSERT NULLIF(public.product_mini_entry('mini-session',jsonb_build_object('proof',browser_digest,'next',NULL)),'{}'::jsonb) IS NULL;
    UPDATE public.product_user_session SET expires_at=now()-interval '1 second',
        local_wechat_issued_at=now()-interval '9 hours' WHERE token_hash=first_digest;
    ASSERT NULLIF(public.product_mini_entry('mini-session',jsonb_build_object('proof',first_digest,'next',NULL)),'{}'::jsonb) IS NULL;
    RAISE NOTICE 'OK 8h, no renewal without consent, no cross-client or expired session';
END;
$test$;
ROLLBACK;
