-- Synthetic fixtures only, run in a freshly initialized isolated database.
BEGIN;
DO $test$
DECLARE
    fp text := repeat('a',64);
    scene text := repeat('e',32);
    ctx jsonb := jsonb_build_object('proof',fp,'id',scene);
    who jsonb := jsonb_build_object('appId','wx0000000000000001','openId','first-mini');
    registration jsonb := who||jsonb_build_object('displayName','试用昵称','loginName','wx-mini-'||repeat('f',20),'passwordHash','scrypt:16384:8:1:'||repeat('0',32)||':'||repeat('0',128));
    topic text; old_owner uuid; registered uuid; res jsonb;
BEGIN
    INSERT INTO public.product_user_account (login_name,display_name,status,password_hash) VALUES('old-user','test','ACTIVE','synthetic') RETURNING user_id INTO old_owner;
    PERFORM public.product_wechat_identity('wx0000000000000002','first-mini','same-union',old_owner);
    PERFORM public.product_wechat_identity('wx0000000000000001','first-mini','same-union',old_owner);
    PERFORM public.product_mini_entry('mini-start',ctx);
    ASSERT public.product_mini_entry('mini-poll',ctx)->>'state'='waiting';
    ASSERT public.product_mini_entry('mini-identify',ctx||who)->>'state'='register';
    ASSERT (SELECT count(*) FROM public.product_user_account)=1;
    ASSERT public.product_mini_entry('mini-poll',ctx)->>'state'='scanned';
    BEGIN
        PERFORM public.product_mini_entry('mini-confirm',ctx||who);
        RAISE EXCEPTION 'unregistered confirmation';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='WECHAT_LOGIN_SESSION'; END;
    BEGIN
        PERFORM public.product_mini_entry('mini-register',ctx||registration||'{"openId":"other"}');
        RAISE EXCEPTION 'wrong user';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='WECHAT_LOGIN_SESSION'; END;
    ASSERT public.product_mini_entry('mini-register',ctx||registration)->>'state'='confirmed';
    SELECT user_id INTO registered FROM public.product_mini_member WHERE open_id='first-mini';
    ASSERT public.product_wechat_identity('wx0000000000000001','first-mini',NULL)=old_owner;
    ASSERT (SELECT display_name FROM public.product_user_account WHERE user_id=registered)='试用昵称';
    ASSERT registered IS NOT NULL AND registered<>old_owner;
    ASSERT (SELECT count(*) FROM public.product_user_session)=0;
    BEGIN
        PERFORM public.product_mini_entry('mini-poll',ctx||jsonb_build_object('proof',repeat('b',64)));
        RAISE EXCEPTION 'wrong proof';
    EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='WECHAT_LOGIN_SESSION'; END;
    res := public.product_mini_entry('mini-poll',ctx||jsonb_build_object('tokenHash',fp,'remember',true));
    ASSERT res->>'state'='confirmed' AND (res->'user'->>'userId')::uuid=registered;
    ASSERT public.product_mini_entry('mini-poll',ctx)->>'state'='expired';
    ASSERT public.product_mini_entry('mini-session',jsonb_build_object('proof',fp,'next',repeat('b',64)))->>'userId'=registered::text;
    ASSERT public.product_mini_entry('mini-session',ctx)='{}'::jsonb;
    ASSERT public.product_mini_entry('mini-register-self',registration)->>'state'='registered';
    ASSERT (SELECT count(*) FROM public.product_user_account)=2;
    PERFORM public.product_mini_entry('mini-start',ctx);
    ASSERT public.product_mini_entry('mini-identify',ctx||who)->>'state'='known';
    ASSERT public.product_mini_entry('mini-confirm',ctx||who)->>'state'='confirmed';
    PERFORM public.product_mini_entry('mini-cancel',ctx);
    ASSERT public.product_mini_entry('mini-poll',ctx)->>'state'='expired';
    PERFORM public.product_mini_entry('mini-start',ctx);
    UPDATE public.product_mini_scan SET expires_at=now()-interval '1 second';
    ASSERT public.product_mini_entry('mini-identify',ctx||who)->>'state'='expired';
    ASSERT (SELECT count(*) FROM public.product_wechat_union_identity)=1;
    ASSERT (SELECT count(*) FROM public.product_user_session)=1;
    ASSERT public.product_mini_entry('mini-web',who||jsonb_build_object('tokenHash',repeat('c',64)))->>'userId'=registered::text;
    ASSERT public.product_mini_entry('mini-web-check',jsonb_build_object('proof',repeat('c',64)))->>'userId'=registered::text;
    ASSERT public.product_mini_entry('mini-web-check',jsonb_build_object('proof',repeat('b',64)))='{}'::jsonb;
    ASSERT public.product_mini_entry('mini-session',jsonb_build_object('proof',repeat('c',64)))='{}'::jsonb;
    ASSERT public.product_mini_entry('mini-owner',who)->>'userId'=registered::text;
    ASSERT (SELECT count(*) FROM public.product_user_session WHERE user_id=old_owner)=0;
    ASSERT (SELECT count(*) FROM public.product_mini_member)=1;
    -- Login via the real web scan consumer must survive a page reload, but not become a desktop session.
    PERFORM public.product_mini_entry('mini-start',ctx||'{"web":true}');
    PERFORM public.product_mini_entry('mini-identify',ctx||who);
    PERFORM public.product_mini_entry('mini-confirm',ctx||who);
    res:=public.product_mini_entry('mini-poll',ctx||jsonb_build_object('tokenHash',repeat('d',64),'remember',true));
    ASSERT res->>'state'='confirmed';
    ASSERT public.product_mini_entry('mini-web-check',jsonb_build_object('proof',repeat('d',64)))->>'userId'=registered::text,'web scan must issue a web session';
    ASSERT public.product_mini_entry('mini-session',jsonb_build_object('proof',repeat('d',64)))='{}'::jsonb;
    ASSERT (SELECT expires_at<=now()+interval '8 hours' FROM public.product_user_session WHERE token_hash=repeat('d',64));
    RAISE NOTICE 'OK previous identical mini OpenID was not linked; only the new account can log in';
    ASSERT NOT has_table_privilege('yhcpower_runtime','public.product_mini_scan','select');
    res:=public.product_mini_entry('mini-notices',who);
    ASSERT res->'channels'='{"account":"mini","project":"mini","article":"mini","alarm":"mini","reply":"off"}'::jsonb;
    FOREACH topic IN ARRAY ARRAY['alarm','article','reply'] LOOP
        res:=public.product_mini_entry('mini-channel',who||jsonb_build_object('topic',topic,'via','mini'));
        ASSERT res->'channels'->>topic='mini';
        BEGIN
            PERFORM public.product_mini_entry('mini-channel',who||jsonb_build_object('topic',topic,'via','service'));
            RAISE EXCEPTION 'unverified switch';
        EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='MINI_FOLLOW_REQUIRED'; END;
        PERFORM public.product_mini_entry('mini-follow',who||jsonb_build_object('serviceId','synthetic-subscriber'));
        res:=public.product_mini_entry('mini-channel',who||jsonb_build_object('topic',topic,'via','service'));
        ASSERT res->'channels'->>topic='service';
        PERFORM public.product_mini_entry('mini-unfollow',who);
        res:=public.product_mini_entry('mini-notices',who);
        ASSERT res->'channels'->>topic='off';
    END LOOP;
    ASSERT res->'preferences'='{"article":false,"reply":false}'::jsonb;
    res:=public.product_mini_entry('mini-preference',who||'{"topic":"article","enabled":true}');
    ASSERT res->'preferences'='{"article":true,"reply":false}'::jsonb;
    PERFORM public.product_mini_entry('mini-preference',who||'{"topic":"reply","enabled":true}');
    INSERT INTO public.product_mini_inbox(user_id,kind,event_id,article_id) VALUES
      (registered,'article','a1','public-1'),(registered,'reply','r1',NULL),(old_owner,'reply','r2',NULL);
    res:=public.product_mini_entry('mini-notices',who);
    ASSERT jsonb_array_length(res->'rows')=2;
    UPDATE public.product_mini_inbox SET withdrawn_at=now() WHERE event_id='a1';
    res:=public.product_mini_entry('mini-notices',who);
    ASSERT jsonb_array_length(res->'rows')=1 AND res->'rows'->0->>'kind'='reply';
    res:=public.product_mini_entry('mini-preference',who||'{"topic":"reply","enabled":false}');
    ASSERT jsonb_array_length(res->'rows')=0;
    ASSERT NOT has_table_privilege('yhcpower_runtime','public.product_mini_inbox','insert');
    ASSERT NOT has_table_privilege('yhcpower_runtime','public.product_mini_inbox','select');
    ASSERT NOT has_table_privilege('yhcpower_runtime','public.product_mini_scan','select');
    RAISE NOTICE 'OK mini inbox isolated by owner, article withdrawal, runtime cannot write or enumerate recipients';
    RAISE NOTICE 'OK mini identity independence, registration, signed-in desktop, refresh, web session, cancellation, expiry';
END $test$;
ROLLBACK;
