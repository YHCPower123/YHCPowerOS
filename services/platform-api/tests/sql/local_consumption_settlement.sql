-- Real identity-owner functions, inside a transaction which the harness rolls back.
DO $$
DECLARE
  owner uuid := gen_random_uuid(); other_owner uuid := gen_random_uuid(); legacy_owner uuid := gen_random_uuid();
  ord jsonb; payment jsonb; payload jsonb; saved jsonb; repeated jsonb;
  receipt uuid := gen_random_uuid(); failed_receipt uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.product_user_account(user_id,login_name,display_name,status,password_hash)
    VALUES(owner,'test-billing-'||owner,'Synthetic billing regression','ACTIVE','unusable-synthetic-hash'),
          (other_owner,'test-billing-'||other_owner,'Synthetic other account','ACTIVE','unusable-synthetic-hash'),
          (legacy_owner,'test-billing-'||legacy_owner,'Synthetic legacy account','ACTIVE','unusable-synthetic-hash');
  INSERT INTO wechat_acceptance.subject(user_id,wechat_identity)
    VALUES(owner,'test-'||owner),(other_owner,'test-'||other_owner);
  INSERT INTO wechat_acceptance.orders(user_id,sku,amount_fen,points)
    VALUES(owner,'POINTS',100,100);
  ord := wechat_acceptance.action('order',jsonb_build_object('owner',owner,'sku','POINTS'));
  ASSERT (ord->>'amountFen')::int = 100, 'Recharge must quote CNY 1.00';
  ASSERT (ord->>'points')::int = 1000, 'CNY 1 must credit 1000 points';
  payment := jsonb_build_object('owner',owner,'orderId',ord->>'id',
    'amountFen',100,'transactionId','MOCK-'||(ord->>'id'));
  PERFORM wechat_acceptance.action('settle',payment);
  repeated := wechat_acceptance.action('settle',payment);
  ASSERT repeated->>'applied' = 'false', 'Duplicate payment must be idempotent';
  ASSERT (wechat_acceptance.account_view(owner)#>>'{balances,personal}')::int=1000,
    'Recharge callback must credit once';
  payload := jsonb_build_object('id',receipt,'at',now(),'operation','bill-archive-review',
    'ruleRevision',2,'delivered',true,'estimatedPoints',75,'totalAmountCny','0.075',
    'modelAmountCny','0.074484','platformAmountCny','0',
    'deductedPoints',0,'deductedAmountCny','0.000','modelCalls','[]'::jsonb,'platformDeliveries','[]'::jsonb);
  saved := wechat_acceptance.consume(owner,payload);
  ASSERT (saved->>'deductedPoints')::int=75, 'Successful delivered task must debit its total';
  ASSERT saved->>'settlementStatus'='APPLIED', 'Settlement must be explicit';
  ASSERT (wechat_acceptance.account_view(owner)#>>'{balances,personal}')::int=925,
    'Wallet must fall from 1000 to 925';
  repeated := wechat_acceptance.consume(owner,payload);
  ASSERT repeated=saved, 'Retry must return immutable original receipt';
  ASSERT (wechat_acceptance.account_view(owner)#>>'{balances,personal}')::int=925,
    'Retry must not charge twice';
  ASSERT (SELECT count(*) FROM wechat_acceptance.points WHERE consumption_id=receipt)=1,
    'Exactly one debit ledger entry';
  BEGIN
    PERFORM wechat_acceptance.consume(other_owner,payload);
    ASSERT false, 'Another account must not reuse receipt';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  payload := payload||jsonb_build_object('id',gen_random_uuid(),'estimatedPoints',926,'totalAmountCny','0.926');
  saved := wechat_acceptance.consume(owner,payload);
  ASSERT saved->>'settlementStatus'='INSUFFICIENT', 'Insufficient balance must be explicit';
  ASSERT NOT (saved->>'delivered')::bool, 'Unpaid result must not be delivered';
  ASSERT (saved->>'deductedPoints')::int=0, 'Insufficient balance must never overdraft';
  payload := payload||jsonb_build_object('id',failed_receipt,'delivered',false,'estimatedPoints',NULL,
    'totalAmountCny',NULL);
  saved := wechat_acceptance.consume(owner,payload);
  ASSERT saved->>'settlementStatus'='NOT_DELIVERED', 'Provider failure must be recorded';
  ASSERT (saved->>'deductedPoints')::int=0, 'Provider failure must never charge';
  ASSERT (wechat_acceptance.account_view(owner)#>>'{balances,personal}')::int=925,
    'Rejected and failed tasks must not alter wallet';
  ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(wechat_acceptance.account_view(owner)->'ledger') l
    WHERE l->>'kind'='CONSUMPTION' AND (l->>'points')::int=-75), 'Ledger must expose signed debit';
  ASSERT (SELECT count(*) FROM wechat_acceptance.orders WHERE user_id=owner AND points=100)=1,
    'Prior payment quote must remain unchanged';
  saved := wechat_acceptance.consume(legacy_owner,payload||jsonb_build_object('id',gen_random_uuid(),
    'delivered',true,'estimatedPoints',75,'totalAmountCny','0.075'));
  ASSERT saved->>'settlementStatus'='TRIAL' AND (saved->>'deductedPoints')::int=0,
    'Only a synthetic WeChat wallet may be charged in local development';
END $$;
