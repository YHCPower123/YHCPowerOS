-- Synthetic fixtures only, run in a freshly initialized isolated database.
BEGIN;
DO $test$
DECLARE
    who jsonb := jsonb_build_object('appId','wx0000000000000001','displayName','新用户','passwordHash',
      'scrypt:16384:8:1:'||repeat('0',32)||':'||repeat('0',128));
    referrer uuid; link uuid; newcomer uuid;
BEGIN
    INSERT INTO public.payment_settings(revision,settings,welcome_login_points,referral_reward_points)
      SELECT revision+1,settings,welcome_login_points,2000 FROM public.payment_settings ORDER BY revision DESC LIMIT 1;
    INSERT INTO public.product_user_account(login_name,display_name,status,password_hash)
      VALUES('referrer','推荐人','ACTIVE','synthetic') RETURNING user_id INTO referrer;
    INSERT INTO public.product_referral_invite(referrer_id) VALUES(referrer) RETURNING code INTO link;
    who := who||jsonb_build_object('invite',link);
    -- Without a verified phone the link earns nothing, but registration still works.
    ASSERT public.product_mini_invited_register('mini-invite-register',who||jsonb_build_object('openId','first',
      'loginName','wx-mini-'||repeat('1',20)))->>'state'='registered';
    ASSERT NOT EXISTS(SELECT 1 FROM public.product_referral_binding);
    ASSERT public.product_record_verified_phone(referrer,'13600000001');
    -- An account that already exists is never bound.
    ASSERT public.product_mini_invited_register('mini-invite-register',who||jsonb_build_object('openId','first',
      'loginName','wx-mini-'||repeat('2',20)))->>'state'='registered';
    ASSERT NOT EXISTS(SELECT 1 FROM public.product_referral_binding);
    -- A first registration is bound and rewarded once, also when the request is repeated.
    FOR i IN 1..2 LOOP
        ASSERT public.product_mini_invited_register('mini-invite-register',who||jsonb_build_object('openId','second',
          'loginName','wx-mini-'||repeat('3',20)))->>'state'='registered';
    END LOOP;
    SELECT user_id INTO newcomer FROM public.product_mini_member WHERE open_id='second';
    ASSERT (SELECT count(*) FROM public.product_referral_binding WHERE referred_id=newcomer AND referrer_id=referrer)=1;
    ASSERT (SELECT sum(delta) FROM public.product_wallet_ledger WHERE user_id=referrer AND referral_referred_id=newcomer)=2000;
    -- An unknown code registers without a referral.
    ASSERT public.product_mini_invited_register('mini-invite-register',who||jsonb_build_object('openId','third',
      'invite',gen_random_uuid(),'loginName','wx-mini-'||repeat('4',20)))->>'state'='registered';
    ASSERT (SELECT count(*) FROM public.product_referral_binding)=1;
END $test$;
ROLLBACK;
