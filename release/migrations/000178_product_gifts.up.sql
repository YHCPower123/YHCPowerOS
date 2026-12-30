BEGIN;
-- OEM editions and points given to a user by the platform. A gift is recorded like a purchase, with the price of
-- that day, but under a channel of its own: it opens the same rights and never counts as money received.
ALTER TABLE public.product_payment_order DROP CONSTRAINT product_payment_order_channel_check;
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_channel_check
 CHECK(channel IN ('WECHAT','ALIPAY','BALANCE','WECHAT_VIRTUAL','GIFT') AND (channel NOT IN ('BALANCE','GIFT') OR kind<>'CASH_TOPUP'));

-- Who gave it, and why. Rows are never changed.
CREATE TABLE public.product_gift (
 order_id uuid PRIMARY KEY REFERENCES public.product_payment_order(order_id),
 months integer NOT NULL DEFAULT 1 CHECK(months BETWEEN 1 AND 36),
 note text NOT NULL CHECK(length(note) BETWEEN 1 AND 160),
 granted_by uuid NOT NULL,
 granted_by_name text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX product_gift_recent ON public.product_gift(created_at DESC,order_id);
ALTER TABLE public.product_gift OWNER TO yhcpower_app;
REVOKE ALL ON public.product_gift FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT ON public.product_gift TO yhcpower_runtime;

-- The totals, notices and messages below are those of 000145, 000148 and 000150 with gifts told apart.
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

CREATE OR REPLACE FUNCTION public.admin_notice_events(since timestamptz)
RETURNS TABLE(kind text, event_key text, amount_fen bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT 'PAYMENT','payment:'||order_id,amount_fen::bigint FROM public.product_payment_order
  WHERE state='FULFILLED' AND channel NOT IN ('BALANCE','GIFT') AND paid_at>since
 UNION ALL SELECT 'WITHDRAWAL','withdrawal:'||request_id,amount_fen::bigint FROM public.product_promotion_withdrawal
  WHERE state='SUBMITTED' AND created_at>since
 UNION ALL SELECT 'REGISTRATION','user:'||user_id,0::bigint FROM public.product_user_account WHERE created_at>since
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

CREATE OR REPLACE VIEW public.customer_order AS
SELECT user_id,order_id,kind,amount_fen,state,created_at,paid_at,expires_at,channel FROM public.product_payment_order;

INSERT INTO public.schema_migration(version) VALUES('000178_product_gifts');
COMMIT;
