BEGIN;
-- Gifts of 000178 may end by themselves and can be taken back. Only what the gift itself still holds is taken: time
-- that has not passed and points that were not used. What the user paid for stays.
ALTER TABLE public.product_gift
 ALTER COLUMN months DROP NOT NULL,
 ADD COLUMN starts_at timestamptz,
 ADD COLUMN ends_at timestamptz, -- NULL: for good.
 ADD COLUMN points_left bigint NOT NULL DEFAULT 0 CHECK(points_left>=0),
 ADD COLUMN points_returned bigint NOT NULL DEFAULT 0 CHECK(points_returned>=0),
 ADD COLUMN revoked_at timestamptz,
 ADD COLUMN revoked_by uuid,
 ADD COLUMN revoked_by_name text NOT NULL DEFAULT '',
 ADD COLUMN revoke_note text CHECK(length(revoke_note) BETWEEN 1 AND 160),
 ADD COLUMN returned_fen bigint NOT NULL DEFAULT 0 CHECK(returned_fen>=0),
 ADD CHECK(ends_at>=starts_at),
 ADD CHECK((revoked_at IS NULL)=(revoked_by IS NULL) AND (revoked_at IS NULL)=(revoke_note IS NULL));
CREATE INDEX product_gift_points_end ON public.product_gift(ends_at) WHERE points_left>0;
GRANT UPDATE(starts_at,ends_at,revoked_at,revoked_by,revoked_by_name,revoke_note,returned_fen) ON public.product_gift TO yhcpower_runtime;

-- A personal or team edition may now have an end: given for some months, or taken back.
ALTER TABLE public.product_oem_entitlement DROP CONSTRAINT product_oem_entitlement_monthly_period;
ALTER TABLE public.product_oem_entitlement ADD CONSTRAINT product_oem_entitlement_monthly_period CHECK(
 (monthly_started_at IS NOT NULL AND monthly_expires_at IS NOT NULL AND monthly_expires_at>monthly_started_at)
 OR (edition<>'PERSONAL_MONTHLY' AND monthly_started_at IS NULL AND monthly_expires_at IS NULL));
-- An edition bought after that belongs to the paid order.
GRANT UPDATE(order_id) ON public.product_oem_entitlement TO yhcpower_runtime;

-- Points that left the account because a gift ended or was taken back. They were not used by anyone.
ALTER TABLE public.product_wallet_ledger ADD COLUMN gift_order_id uuid UNIQUE REFERENCES public.product_gift(order_id),
 ADD CONSTRAINT product_wallet_gift_end CHECK(gift_order_id IS NULL OR delta<0);

-- Given points are used before paid ones, those that end first come first.
CREATE FUNCTION public.product_gift_use(owner_id uuid,used bigint,at timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE gift record; part bigint;
BEGIN
 FOR gift IN SELECT g.order_id,g.points_left FROM public.product_gift g JOIN public.product_payment_order o USING(order_id)
  WHERE o.user_id=owner_id AND g.points_left>0 AND g.created_at<=at ORDER BY g.ends_at NULLS LAST,g.created_at,g.order_id
 LOOP
  EXIT WHEN used<=0;
  part:=least(used,gift.points_left);
  UPDATE public.product_gift SET points_left=points_left-part WHERE order_id=gift.order_id;
  used:=used-part;
 END LOOP;
END $$;
-- Every use of points holds the lock of the wallet, so two uses never count the same gift.
CREATE FUNCTION public.product_gift_used() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN PERFORM public.product_gift_use(NEW.user_id,-NEW.delta,'infinity'); RETURN NULL; END $$;
CREATE TRIGGER product_gift_used AFTER INSERT ON public.product_wallet_ledger
 FOR EACH ROW WHEN(NEW.delta<0 AND NEW.gift_order_id IS NULL) EXECUTE FUNCTION public.product_gift_used();

-- Takes the unused points of one gift out of the account and says how many. NULL: a running request holds them, try later.
CREATE FUNCTION public.product_gift_take(gift uuid) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE owner_id uuid; available bigint; unused bigint; freed bigint;
BEGIN
 SELECT o.user_id INTO owner_id FROM public.product_gift g JOIN public.product_payment_order o USING(order_id) WHERE g.order_id=gift AND g.points_left>0;
 IF owner_id IS NULL THEN RETURN 0; END IF;
 SELECT available_points INTO available FROM public.product_wallet WHERE user_id=owner_id FOR UPDATE;
 SELECT points_left INTO unused FROM public.product_gift WHERE order_id=gift;
 IF unused=0 THEN RETURN 0; END IF;
 IF available<unused THEN
  WITH ended AS (UPDATE public.product_wallet_hold SET released_at=now() WHERE user_id=owner_id AND released_at IS NULL AND expires_at<=now()
   RETURNING reserved_points) SELECT coalesce(sum(reserved_points),0) INTO freed FROM ended;
  available:=available+freed;
  UPDATE public.product_wallet SET available_points=available WHERE user_id=owner_id;
  IF available<unused THEN
   IF EXISTS(SELECT 1 FROM public.product_wallet_hold WHERE user_id=owner_id AND released_at IS NULL) THEN RETURN NULL; END IF;
   unused:=available;
  END IF;
 END IF;
 UPDATE public.product_gift SET points_left=0,points_returned=unused WHERE order_id=gift;
 IF unused>0 THEN
  UPDATE public.product_wallet SET available_points=available_points-unused WHERE user_id=owner_id;
  INSERT INTO public.product_wallet_ledger(event_id,user_id,delta,gift_order_id) VALUES(gen_random_uuid(),owner_id,-unused,gift);
 END IF;
 RETURN unused;
END $$;
ALTER FUNCTION public.product_gift_use(uuid,bigint,timestamptz) OWNER TO yhcpower_app;
ALTER FUNCTION public.product_gift_used() OWNER TO yhcpower_app;
ALTER FUNCTION public.product_gift_take(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_gift_use(uuid,bigint,timestamptz),public.product_gift_used(),public.product_gift_take(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.product_gift_take(uuid) TO yhcpower_runtime;

-- Gifts made before this version: when each one runs, and what is left of its points.
UPDATE public.product_gift g SET starts_at=g.created_at,points_left=o.points+o.oem_bonus_points,
 months=CASE WHEN o.kind='PERSONAL_MONTHLY' THEN g.months END
 FROM public.product_payment_order o WHERE o.order_id=g.order_id;
DO $$
DECLARE entry record; owner_id uuid; until timestamptz; first timestamptz;
BEGIN
 FOR entry IN SELECT o.order_id,o.user_id,o.paid_at,coalesce(g.months,1) AS months,g.order_id IS NOT NULL AS given
  FROM public.product_payment_order o LEFT JOIN public.product_gift g USING(order_id)
  WHERE o.kind='PERSONAL_MONTHLY' AND o.state='FULFILLED'
   AND o.user_id IN (SELECT p.user_id FROM public.product_gift JOIN public.product_payment_order p USING(order_id) WHERE p.kind='PERSONAL_MONTHLY')
  ORDER BY o.user_id,o.paid_at,o.order_id
 LOOP
  IF owner_id IS DISTINCT FROM entry.user_id THEN owner_id:=entry.user_id; until:=NULL; END IF;
  first:=greatest(until,entry.paid_at);
  until:=(first AT TIME ZONE 'Asia/Shanghai'+make_interval(months=>entry.months)) AT TIME ZONE 'Asia/Shanghai';
  IF entry.given THEN UPDATE public.product_gift SET starts_at=first,ends_at=until WHERE order_id=entry.order_id; END IF;
 END LOOP;
 FOR entry IN SELECT l.user_id,-l.delta AS used,l.recorded_at FROM public.product_wallet_ledger l
  WHERE l.delta<0 AND l.user_id IN (SELECT p.user_id FROM public.product_gift JOIN public.product_payment_order p USING(order_id))
  ORDER BY l.recorded_at,l.event_id
 LOOP PERFORM public.product_gift_use(entry.user_id,entry.used,entry.recorded_at); END LOOP;
END $$;

-- The totals and messages of 000178, without what was taken back and with the end of a gift.
CREATE OR REPLACE FUNCTION public.admin_business_summary()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date AS day),
 users AS (SELECT (created_at AT TIME ZONE 'Asia/Shanghai')::date AS day,status FROM public.product_user_account),
 -- Money that came in. Paying with an existing balance is not new money.
 paid AS (SELECT (paid_at AT TIME ZONE 'Asia/Shanghai')::date AS day,kind,amount_fen::bigint AS fen
  FROM public.product_payment_order WHERE state='FULFILLED' AND channel NOT IN ('BALANCE','GIFT')),
 -- What was given away, at the price of that day, without what was taken back. Never part of the money that came in.
 gifts AS (SELECT (paid_at AT TIME ZONE 'Asia/Shanghai')::date AS day,amount_fen::bigint-returned_fen AS fen
  FROM public.product_payment_order JOIN public.product_gift USING(order_id) WHERE state='FULFILLED' AND channel='GIFT'),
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
   WHEN 'PROJECT_PACK' THEN '加购的云端项目数量已生效' WHEN 'TEAM' THEN '团队 OEM 版已开通' WHEN 'PERSONAL_MONTHLY' THEN '个人 OEM 版（按月）已开通' ELSE '个人 OEM 版已开通' END
   ||coalesce('，有效期到 '||to_char(g.ends_at AT TIME ZONE 'Asia/Shanghai','YYYY"年"FMMM"月"FMDD"日"'),''),
  -- Nothing was paid for a gift.
  CASE WHEN o.channel='GIFT' THEN 0 ELSE o.amount_fen END
 FROM public.product_payment_order o JOIN public.product_mini_member USING(user_id)
 LEFT JOIN public.product_gift g USING(order_id)
 JOIN public.user_message_topic t ON t.topic='account'
 WHERE o.state='FULFILLED' AND g.revoked_at IS NULL AND o.paid_at>greatest(t.since,now()-interval '3 days')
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

INSERT INTO public.schema_migration(version) VALUES('000180_gift_terms');
COMMIT;
