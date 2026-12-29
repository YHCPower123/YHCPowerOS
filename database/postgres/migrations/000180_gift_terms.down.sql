BEGIN;
-- The program before this one knows neither the end of a gift nor what was taken back.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.product_gift JOIN public.product_payment_order USING(order_id)
  WHERE revoked_at IS NOT NULL OR points_returned>0 OR (ends_at IS NOT NULL AND kind<>'PERSONAL_MONTHLY')) THEN RAISE EXCEPTION 'GIFT_ROLLBACK_HAS_DATA'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.admin_business_summary()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date AS day),
 users AS (SELECT (created_at AT TIME ZONE 'Asia/Shanghai')::date AS day,status FROM public.product_user_account),
 -- Money that came in. Paying with an existing balance is not new money.
 paid AS (SELECT (paid_at AT TIME ZONE 'Asia/Shanghai')::date AS day,kind,amount_fen::bigint AS fen
  FROM public.product_payment_order WHERE state='FULFILLED' AND channel NOT IN ('BALANCE','GIFT')),
 -- What was given away, at the price of that day. It is never part of the money that came in.
 gifts AS (SELECT (paid_at AT TIME ZONE 'Asia/Shanghai')::date AS day,amount_fen::bigint AS fen
  FROM public.product_payment_order WHERE state='FULFILLED' AND channel='GIFT'),
 days AS (SELECT generate_series(day-29,day,interval '1 day')::date AS day FROM today)
 SELECT jsonb_build_object(
  'users',(SELECT jsonb_build_object('total',count(users.day),'waiting',count(*) FILTER(WHERE status='PENDING_ACTIVATION'),
    'today',count(*) FILTER(WHERE users.day=today.day),
    'month',count(*) FILTER(WHERE users.day>=date_trunc('month',today.day)::date),
    'signedIn',(SELECT count(DISTINCT user_id) FROM public.product_user_session WHERE expires_at>now()))
   FROM today LEFT JOIN users ON true),
  'payments',(SELECT jsonb_build_object('totalFen',coalesce(sum(fen),0),'orders',count(fen),
    'todayFen',coalesce(sum(fen) FILTER(WHERE paid.day=today.day),0),
    'monthFen',coalesce(sum(fen) FILTER(WHERE paid.day>=date_trunc('month',today.day)::date),0),
    'monthTopUpFen',coalesce(sum(fen) FILTER(WHERE kind='CASH_TOPUP' AND paid.day>=date_trunc('month',today.day)::date),0),
    'monthOrders',count(fen) FILTER(WHERE paid.day>=date_trunc('month',today.day)::date),
    'refundedFen',(SELECT coalesce(sum(amount_fen),0) FROM public.product_verified_refund))
   FROM today LEFT JOIN paid ON true),
  'gifts',(SELECT jsonb_build_object('totalFen',coalesce(sum(fen),0),'count',count(fen),
    'monthFen',coalesce(sum(fen) FILTER(WHERE gifts.day>=date_trunc('month',today.day)::date),0))
   FROM today LEFT JOIN gifts ON true),
  'withdrawals',(SELECT jsonb_build_object('waiting',count(*),'waitingFen',coalesce(sum(amount_fen),0))
   FROM public.product_promotion_withdrawal WHERE state='SUBMITTED'),
  'days',(SELECT jsonb_agg(jsonb_build_object('day',days.day,
    'users',(SELECT count(*) FROM users WHERE users.day=days.day),
    'paidFen',(SELECT coalesce(sum(fen),0) FROM paid WHERE paid.day=days.day)) ORDER BY days.day) FROM days))
$$;

CREATE OR REPLACE FUNCTION public.user_message_collect() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE added integer; total integer; due record; sent bigint;
BEGIN
 -- A reply that never came. Sending again could reach the user twice.
 UPDATE public.user_message SET state='UNKNOWN',reason='NO_ANSWER',updated_at=now()
  WHERE state='SENDING' AND updated_at<now()-interval '10 minutes';
 UPDATE public.user_message SET state='INBOX',reason='TOO_OLD',updated_at=now() WHERE state='WAITING' AND created_at<now()-interval '1 day';
 INSERT INTO public.user_message(user_id,topic,event_key,title,detail,amount_fen)
 SELECT o.user_id,'account','payment:'||o.order_id,
  CASE WHEN o.channel='GIFT' THEN CASE o.kind WHEN 'POINTS' THEN '平台赠送的源力点已到账' ELSE '平台赠送的套餐已开通' END ELSE
  CASE o.kind WHEN 'CASH_TOPUP' THEN '充值已到账' WHEN 'POINTS' THEN '源力点已到账' WHEN 'PROJECT_PACK' THEN '云端项目加购成功' ELSE '套餐已开通' END END,
  CASE o.kind WHEN 'CASH_TOPUP' THEN '已存入账户余额' WHEN 'POINTS' THEN o.points||' 源力点已存入账户'
   WHEN 'PROJECT_PACK' THEN '加购的云端项目数量已生效' WHEN 'TEAM' THEN '团队 OEM 版已开通' WHEN 'PERSONAL_MONTHLY' THEN '个人 OEM 版（按月）已开通' ELSE '个人 OEM 版已开通' END,
  -- Nothing was paid for a gift.
  CASE WHEN o.channel='GIFT' THEN 0 ELSE o.amount_fen END
 FROM public.product_payment_order o JOIN public.product_mini_member USING(user_id)
 JOIN public.user_message_topic t ON t.topic='account'
 WHERE o.state='FULFILLED' AND o.paid_at>greatest(t.since,now()-interval '3 days')
 ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS total=ROW_COUNT;
 FOR due IN
  SELECT p.owner_user_id AS user_id,array_agg(v.version_id) AS versions,min(v.expires_at) AS first_end
  FROM public.cloud_project p
  JOIN LATERAL(SELECT x.cloud_project_version_id FROM public.cloud_project_version x WHERE x.cloud_project_id=p.cloud_project_id ORDER BY x.version DESC LIMIT 1) latest ON true
  JOIN public.cloud_temporary_version v ON v.version_id=latest.cloud_project_version_id
  JOIN public.product_mini_member m ON m.user_id=p.owner_user_id
  CROSS JOIN public.cloud_temporary_message_settings s
  WHERE v.status='ACTIVE' AND v.expires_at>now() AND v.expires_at<=now()+make_interval(days=>s.days_before)
   AND NOT EXISTS(SELECT 1 FROM public.user_message_project d WHERE d.version_id=v.version_id)
  GROUP BY 1
 LOOP
  INSERT INTO public.user_message(user_id,topic,event_key,title,detail)
  VALUES(due.user_id,'project','expiry:'||due.versions[1],'云端临时项目即将到期',
   cardinality(due.versions)||' 个项目 '||to_char(due.first_end AT TIME ZONE 'Asia/Shanghai','FMMM"月"FMDD"日"')||'到期')
  ON CONFLICT DO NOTHING RETURNING message_id INTO sent;
  IF sent IS NOT NULL THEN
   INSERT INTO public.user_message_project SELECT v,sent FROM unnest(due.versions) v ON CONFLICT DO NOTHING;
   total:=total+1;
  END IF;
 END LOOP;
 RETURN total;
END $$;

DROP TRIGGER product_gift_used ON public.product_wallet_ledger;
DROP FUNCTION public.product_gift_take(uuid),public.product_gift_used(),public.product_gift_use(uuid,bigint,timestamptz);
ALTER TABLE public.product_wallet_ledger DROP COLUMN gift_order_id;
REVOKE UPDATE(order_id) ON public.product_oem_entitlement FROM yhcpower_runtime;
ALTER TABLE public.product_oem_entitlement DROP CONSTRAINT product_oem_entitlement_monthly_period;
ALTER TABLE public.product_oem_entitlement ADD CONSTRAINT product_oem_entitlement_monthly_period CHECK(
 (edition='PERSONAL_MONTHLY' AND monthly_started_at IS NOT NULL AND monthly_expires_at>monthly_started_at AND monthly_expires_at IS NOT NULL)
 OR (edition<>'PERSONAL_MONTHLY' AND monthly_started_at IS NULL AND monthly_expires_at IS NULL));
REVOKE UPDATE ON public.product_gift FROM yhcpower_runtime;
UPDATE public.product_gift SET months=1 WHERE months IS NULL;
ALTER TABLE public.product_gift ALTER COLUMN months SET NOT NULL,
 DROP COLUMN starts_at,DROP COLUMN ends_at,DROP COLUMN points_left,DROP COLUMN points_returned,DROP COLUMN revoked_at,
 DROP COLUMN revoked_by,DROP COLUMN revoked_by_name,DROP COLUMN revoke_note,DROP COLUMN returned_fen;
DELETE FROM public.schema_migration WHERE version='000180_gift_terms';
COMMIT;
