-- Run inside a transaction rolled back by the verification harness.
DO $$
DECLARE
  inviter uuid := gen_random_uuid();
  invitee uuid := gen_random_uuid();
  receipt_id uuid := gen_random_uuid();
  order_data jsonb;
  receipt jsonb;
  settled jsonb;
  summaries jsonb;
  referral_page jsonb;
BEGIN
  INSERT INTO public.product_user_account(user_id,login_name,display_name,status,password_hash)
  VALUES
    (inviter,'test-account-summary-'||inviter,'Synthetic inviter','ACTIVE','synthetic-unused'),
    (invitee,'test-account-summary-'||invitee,'Synthetic invitee','ACTIVE','synthetic-unused');
  INSERT INTO wechat_acceptance.subject(user_id,wechat_identity)
  VALUES (inviter,'test-'||inviter),(invitee,'test-'||invitee);
  INSERT INTO wechat_acceptance.referral(referred_user_id,referrer_id,reward_points)
  VALUES (invitee,inviter,0);
  order_data := wechat_acceptance.action('order',jsonb_build_object('owner',inviter,'sku','POINTS'));
  PERFORM wechat_acceptance.action('settle',jsonb_build_object('owner',inviter,
    'orderId',order_data->>'id','amountFen',100,'transactionId','MOCK-'||(order_data->>'id')));

  receipt := current_setting('yhcpower.account_management_test_receipt')::jsonb ||
    jsonb_build_object('id',receipt_id,'at',now(),'ruleRevision',3);
  settled := wechat_acceptance.consume(inviter,receipt);
  ASSERT settled->>'settlementStatus'='APPLIED';
  ASSERT (settled->>'deductedPoints')::int=102;
  ASSERT settled=wechat_acceptance.consume(inviter,receipt);
  summaries := public.account_management_summaries(ARRAY[inviter],true);
  ASSERT jsonb_array_length(summaries)=1;
  ASSERT summaries#>>'{0,userId}'=inviter::text;
  ASSERT summaries#>>'{0,registeredAt}' IS NOT NULL;
  ASSERT summaries#>>'{0,phone}' IS NULL;
  ASSERT (summaries#>>'{0,balances,personal}')::int=898;
  ASSERT (summaries#>>'{0,spentPoints}')::int=102;
  ASSERT summaries#>>'{0,spentAmountCny}'='0.102';
  ASSERT public.account_management_summaries(ARRAY[inviter],false)#>>'{0,balances}' IS NULL;
  referral_page := public.account_management_local_referrals(inviter,0);
  ASSERT referral_page#>>'{items,0,userId}'=invitee::text;
  ASSERT (referral_page#>>'{items,0,rewardPoints}')::int=0;
  ASSERT jsonb_array_length(public.account_management_local_referrals(invitee,0)->'items')=0;
  ASSERT has_function_privilege('yhcpower_runtime','public.account_management_summaries(uuid[],boolean)','EXECUTE');
  ASSERT has_function_privilege('yhcpower_runtime','public.account_management_local_referrals(uuid,integer)','EXECUTE');
END $$;
