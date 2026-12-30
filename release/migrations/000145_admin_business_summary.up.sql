BEGIN;
-- Totals for the admin home page. Only counts and sums leave the function; no person can be recognised in them,
-- so the runtime needs no rights on accounts and sign-ins. Days and months follow Beijing time.
CREATE FUNCTION public.admin_business_summary()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date AS day),
 users AS (SELECT (created_at AT TIME ZONE 'Asia/Shanghai')::date AS day,status FROM public.product_user_account),
 -- Money that came in. Paying with an existing balance is not new money.
 paid AS (SELECT (paid_at AT TIME ZONE 'Asia/Shanghai')::date AS day,kind,amount_fen::bigint AS fen
  FROM public.product_payment_order WHERE state='FULFILLED' AND channel<>'BALANCE'),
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
  'withdrawals',(SELECT jsonb_build_object('waiting',count(*),'waitingFen',coalesce(sum(amount_fen),0))
   FROM public.product_promotion_withdrawal WHERE state='SUBMITTED'),
  'days',(SELECT jsonb_agg(jsonb_build_object('day',days.day,
    'users',(SELECT count(*) FROM users WHERE users.day=days.day),
    'paidFen',(SELECT coalesce(sum(fen),0) FROM paid WHERE paid.day=days.day)) ORDER BY days.day) FROM days))
$$;
ALTER FUNCTION public.admin_business_summary() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.admin_business_summary() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_business_summary() TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000145_admin_business_summary');
COMMIT;
