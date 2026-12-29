-- Synthetic fixtures only, run in a freshly initialized isolated database.
BEGIN;
ALTER TABLE public.product_oem_entitlement DISABLE TRIGGER ALL;
DO $test$
DECLARE
    who jsonb := jsonb_build_object('appId','wx0000000000000001','displayName','新用户','passwordHash',
      'scrypt:16384:8:1:'||repeat('0',32)||':'||repeat('0',128));
    oem uuid; org uuid := gen_random_uuid(); newcomer uuid; scan text; n integer := 0; source uuid; oid text;
BEGIN
    INSERT INTO public.product_user_account(login_name,display_name,status,password_hash)
      VALUES('oem-owner','OEM 用户','ACTIVE','synthetic') RETURNING user_id INTO oem;
    INSERT INTO public.product_oem_entitlement(organization_id,administrator_id,edition,order_id,monthly_started_at,monthly_expires_at)
      VALUES(org,oem,'PERSONAL_MONTHLY',gen_random_uuid(),now(),now()+interval '30 days');
    -- first: a new user in the OEM client. second: unknown package. third: a benefit that has ended.
    FOREACH oid IN ARRAY ARRAY['first','second','third'] LOOP
        n := n+1; scan := md5(oid);
        source := CASE WHEN oid='second' THEN gen_random_uuid() ELSE org END;
        IF oid='third' THEN
            UPDATE public.product_oem_entitlement SET monthly_started_at=now()-interval '31 days',monthly_expires_at=now()-interval '1 day';
        END IF;
        ASSERT public.product_mini_start_from('mini-start',jsonb_build_object('id',scan,'proof',repeat('a',64),
          'web',false,'organization',source)) ? 'expiresAt';
        ASSERT public.product_mini_entry('mini-identify',who||jsonb_build_object('id',scan,'openId',oid))->>'state'='register';
        ASSERT public.product_mini_entry('mini-register',who||jsonb_build_object('id',scan,'openId',oid,
          'loginName','wx-mini-'||repeat(n::text,20)))->>'state'='confirmed';
        ASSERT public.product_mini_entry('mini-poll',jsonb_build_object('id',scan,'proof',repeat('a',64),
          'tokenHash',repeat(n::text,64)))->>'state'='confirmed';
    END LOOP;
    SELECT user_id INTO newcomer FROM public.product_mini_member WHERE open_id='first';
    ASSERT (SELECT array_agg(referred_id) FROM public.product_referral_binding WHERE referrer_id=oem)=ARRAY[newcomer];
    ASSERT NOT EXISTS(SELECT 1 FROM public.product_mini_scan_source);
    -- Someone who is registered already only signs in.
    UPDATE public.product_oem_entitlement SET monthly_expires_at=now()+interval '30 days';
    scan := md5('again');
    PERFORM public.product_mini_start_from('mini-start',jsonb_build_object('id',scan,'proof',repeat('a',64),'web',false,'organization',org));
    ASSERT public.product_mini_entry('mini-identify',who||jsonb_build_object('id',scan,'openId','second'))->>'state'='known';
    ASSERT public.product_mini_entry('mini-confirm',who||jsonb_build_object('id',scan,'openId','second'))->>'state'='confirmed';
    ASSERT (SELECT count(*) FROM public.product_referral_binding)=1;
END $test$;
ROLLBACK;
