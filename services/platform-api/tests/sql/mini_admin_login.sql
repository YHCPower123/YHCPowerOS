-- Synthetic fixtures only, run in a freshly initialized isolated database.
BEGIN;
DO $test$
DECLARE
    mini constant text := 'wx0000000000000001';
    who jsonb := jsonb_build_object('appId',mini,'openId','mini-admin-user');
    scan jsonb := jsonb_build_object('id',repeat('e',32),'proof',repeat('a',64));
    adm jsonb := jsonb_build_object('id','ad3c15a0'||repeat('1',24),'proof',repeat('b',64));
    old_owner uuid; admin_owner uuid; res jsonb;
BEGIN
    INSERT INTO public.product_user_account(login_name,display_name,status,password_hash)
      VALUES('old-user','老用户','ACTIVE','synthetic') RETURNING user_id INTO old_owner;
    PERFORM public.product_wechat_identity('wx0000000000000002','official-old','union-old',old_owner);
    -- An administrator registers in the mini program first; the official-account identity gives no access.
    BEGIN
        PERFORM public.product_mini_admin('mini-admin-start',adm);
        PERFORM public.product_mini_admin('mini-admin-identify',adm||who||'{"openId":"official-old"}');
        RAISE EXCEPTION 'official identity accepted';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='ACCOUNT_SESSION_REQUIRED'; END;
    PERFORM public.product_mini_entry('mini-register-self',who||jsonb_build_object('displayName','管理员','loginName',
      'wx-mini-'||repeat('f',20),'passwordHash','scrypt:16384:8:1:'||repeat('0',32)||':'||repeat('0',128)));
    SELECT user_id INTO admin_owner FROM public.product_mini_member WHERE open_id='mini-admin-user';
    ASSERT admin_owner<>old_owner;
    PERFORM public.product_mini_entry('mini-start',scan);
    PERFORM public.product_mini_entry('mini-identify',scan||who);
    PERFORM public.product_mini_entry('mini-confirm',scan||who);
    PERFORM public.product_mini_entry('mini-poll',scan||jsonb_build_object('tokenHash',repeat('c',64)));

    -- Administrator scan: identify, confirm, one session of 8 hours, no crossing with product sessions.
    PERFORM public.product_mini_admin('mini-admin-start',adm);
    ASSERT public.product_mini_admin('mini-admin-poll',adm)->>'state'='waiting';
    BEGIN
        PERFORM public.product_mini_admin('mini-admin-confirm',adm||who);
        RAISE EXCEPTION 'confirmed without a scan';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='WECHAT_LOGIN_SESSION'; END;
    BEGIN
        PERFORM public.product_mini_admin('mini-admin-identify',adm||who||'{"openId":"stranger"}');
        RAISE EXCEPTION 'unregistered administrator';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='ACCOUNT_SESSION_REQUIRED'; END;
    ASSERT public.product_mini_entry('mini-identify',adm||who)->>'state'='expired';
    ASSERT public.product_mini_admin('mini-admin-identify',adm||who)->>'state'='known';
    ASSERT public.product_mini_admin('mini-admin-poll',adm)->>'state'='scanned';
    ASSERT public.product_mini_admin('mini-admin-confirm',adm||who)->>'state'='confirmed';
    BEGIN
        PERFORM public.product_mini_admin('mini-admin-poll',adm||jsonb_build_object('proof',repeat('d',64)));
        RAISE EXCEPTION 'wrong proof';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='WECHAT_LOGIN_SESSION'; END;
    ASSERT public.product_mini_admin('mini-admin-poll',adm||jsonb_build_object('tokenHash',repeat('f',64)))->>'state'='confirmed';
    ASSERT public.product_mini_admin('mini-admin-poll',adm)->>'state'='expired';
    res := public.product_mini_admin('mini-admin-session',jsonb_build_object('proof',repeat('f',64)));
    ASSERT (res->>'userId')::uuid=admin_owner AND res->>'wechatOpenId'='mini-admin-user' AND res->>'wechatAppId'=mini;
    ASSERT public.product_mini_admin('mini-admin-session',jsonb_build_object('proof',repeat('c',64)))='{}'::jsonb;
    ASSERT public.product_mini_entry('mini-session',jsonb_build_object('proof',repeat('f',64)))='{}'::jsonb;
    ASSERT public.product_mini_entry('mini-web-check',jsonb_build_object('proof',repeat('f',64)))='{}'::jsonb;
    BEGIN
        PERFORM public.product_mini_admin('mini-admin-start',scan);
        RAISE EXCEPTION 'product scene accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
END $test$;
ROLLBACK;
