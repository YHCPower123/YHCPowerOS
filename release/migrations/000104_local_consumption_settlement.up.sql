BEGIN;
-- Local simulator only. Existing credits and trial receipts remain immutable.
ALTER TABLE public.consumption_billing_record ADD UNIQUE(id,user_id);
ALTER TABLE wechat_acceptance.points
  ADD COLUMN consumption_id uuid UNIQUE,
  ADD FOREIGN KEY(consumption_id,user_id) REFERENCES public.consumption_billing_record(id,user_id),
  DROP CONSTRAINT points_check,
  DROP CONSTRAINT points_delta_check,
  ADD CHECK(num_nonnulls(order_id,referral_id,consumption_id)=1),
  ADD CHECK((consumption_id IS NULL AND delta>0) OR
            (consumption_id IS NOT NULL AND delta<0 AND team_id IS NULL));

DO $patch$
DECLARE definition text;
BEGIN
  SELECT pg_get_functiondef('wechat_acceptance.action(text,jsonb)'::regprocedure) INTO definition;
  IF position('credit:=CASE WHEN sku_code IN (''POINTS'',''TEAM_POINTS'') THEN 100 ELSE 0 END;' IN definition)=0
      OR position('AND paid_at IS NULL AND created_at+interval ''15 minutes''' IN definition)=0 THEN
    RAISE EXCEPTION 'Unexpected existing recharge function';
  END IF;
  definition := replace(definition,'THEN 100 ELSE 0 END','THEN 1000 ELSE 0 END');
  -- Never reuse an old unpaid quote whose offered points use the old conversion.
  definition := replace(definition,'AND paid_at IS NULL AND created_at+interval ''15 minutes''',
    'AND points=credit AND paid_at IS NULL AND created_at+interval ''15 minutes''');
  EXECUTE definition;
  SELECT pg_get_functiondef('wechat_acceptance.account_view(uuid)'::regprocedure) INTO definition;
  IF position('coalesce(o.paid_at,r.registered_at)' IN definition)=0 THEN
    RAISE EXCEPTION 'Unexpected existing account ledger projection';
  END IF;
  definition := replace(definition,
    '''kind'',CASE WHEN l.referral_id IS NULL THEN ''PAYMENT'' ELSE ''REFERRAL'' END',
    '''kind'',CASE WHEN l.consumption_id IS NOT NULL THEN ''CONSUMPTION'' WHEN l.referral_id IS NULL THEN ''PAYMENT'' ELSE ''REFERRAL'' END,''consumptionId'',l.consumption_id');
  definition := replace(definition,'coalesce(o.paid_at,r.registered_at)','coalesce(o.paid_at,r.registered_at,c.occurred_at)');
  definition := replace(definition,'WHERE x.user_id=owner',
    'LEFT JOIN public.consumption_billing_record c ON c.id=x.consumption_id WHERE x.user_id=owner');
  EXECUTE definition;
END $patch$;

CREATE FUNCTION wechat_acceptance.consume(owner uuid, receipt jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  subject wechat_acceptance.subject%ROWTYPE;
  existing public.consumption_billing_record%ROWTYPE;
  receipt_id uuid := (receipt->>'id')::uuid;
  points integer := (receipt->>'estimatedPoints')::integer;
  balance bigint; status text; delivered boolean := (receipt->>'delivered')::boolean;
BEGIN
  -- Serialize with recharges and other debits on the existing wallet owner.
  SELECT s.* INTO subject FROM wechat_acceptance.subject s
    JOIN public.product_user_account a USING(user_id)
    WHERE s.user_id=owner AND a.status='ACTIVE' FOR UPDATE OF s;
  IF subject.user_id IS NULL AND NOT EXISTS(SELECT 1 FROM public.product_user_account a
      WHERE a.user_id=owner AND a.status='ACTIVE') THEN
    RAISE insufficient_privilege USING MESSAGE='ACCOUNT_SESSION_REQUIRED';
  END IF;
  SELECT * INTO existing FROM public.consumption_billing_record WHERE id=receipt_id;
  IF existing.id IS NOT NULL THEN
    IF existing.user_id<>owner THEN RAISE insufficient_privilege USING MESSAGE='CONSUMPTION_OWNER_MISMATCH'; END IF;
    RETURN existing.detail;
  END IF;
  IF subject.wechat_identity IS NULL OR subject.wechat_identity !~ '^(demo-|test-)' THEN
    status := 'TRIAL';
  ELSIF NOT delivered THEN status := 'NOT_DELIVERED';
  ELSIF points IS NULL THEN status := 'UNPRICED'; delivered := false;
  ELSE
    IF points<0 OR (receipt->>'totalAmountCny')::numeric IS DISTINCT FROM points::numeric/1000 THEN
      RAISE EXCEPTION 'CONSUMPTION_TOTAL_INVALID';
    END IF;
    SELECT coalesce(sum(delta),0) INTO balance FROM wechat_acceptance.points
      WHERE user_id=owner AND team_id IS NULL;
    IF balance<points THEN status := 'INSUFFICIENT'; delivered := false;
    ELSE status := 'APPLIED'; END IF;
  END IF;
  receipt := receipt || jsonb_build_object('settlementMode','LOCAL_SIMULATION',
    'settlementStatus',status,'delivered',delivered,
    'deductedPoints',CASE WHEN status='APPLIED' THEN points ELSE 0 END,
    'deductedAmountCny',CASE WHEN status='APPLIED' THEN to_char(points::numeric/1000,'FM9999999990.000') ELSE '0.000' END);
  INSERT INTO public.consumption_billing_record(id,user_id,occurred_at,rule_revision,delivered,detail)
    VALUES(receipt_id,owner,(receipt->>'at')::timestamptz,(receipt->>'ruleRevision')::integer,delivered,receipt);
  IF status='APPLIED' AND points>0 THEN
    INSERT INTO wechat_acceptance.points(user_id,consumption_id,delta) VALUES(owner,receipt_id,-points);
  END IF;
  RETURN receipt;
END $$;
ALTER FUNCTION wechat_acceptance.consume(uuid,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION wechat_acceptance.consume(uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wechat_acceptance.consume(uuid,jsonb) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000104_local_consumption_settlement');
COMMIT;
