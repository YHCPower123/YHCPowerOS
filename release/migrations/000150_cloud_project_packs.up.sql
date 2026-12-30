BEGIN;
-- Team OEM users keep 300 projects, and OEM users can buy more projects for a year at a time.
ALTER TABLE public.product_payment_order DROP CONSTRAINT product_payment_order_kind_check;
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_kind_check
 CHECK(kind IN ('POINTS','PERSONAL','TEAM','PERSONAL_MONTHLY','CASH_TOPUP','PROJECT_PACK'));

-- One row per paid order. A renewal starts where the renewed one ends, so paying early loses no time.
CREATE TABLE public.cloud_project_pack (
 order_id uuid PRIMARY KEY REFERENCES public.product_payment_order(order_id),
 owner_user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
 projects integer NOT NULL CHECK(projects BETWEEN 1 AND 10000),
 starts_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 renews uuid UNIQUE REFERENCES public.cloud_project_pack(order_id),
 CHECK(expires_at>starts_at)
);
CREATE INDEX cloud_project_pack_by_owner ON public.cloud_project_pack(owner_user_id,expires_at);

-- What is added counts on top of the general limit and of a limit of one's own.
CREATE OR REPLACE FUNCTION public.cloud_project_terms(owner_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH rule AS (
  SELECT r.content->'tiers' AS tiers FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
  WHERE s.country_code='CN' AND s.rule_key='ACCOUNT_ACCESS'
 ), tier AS (
  SELECT 'REGISTERED' AS name UNION
  SELECT CASE edition WHEN 'TEAM' THEN 'TEAM_OEM' ELSE 'OEM' END FROM public.product_oem_active_entitlement WHERE administrator_id=owner_id
 ), terms AS (
  SELECT tier.name,coalesce((rule.tiers->tier.name->>'projects')::integer,CASE tier.name WHEN 'REGISTERED' THEN 10 WHEN 'OEM' THEN 100 ELSE 300 END) AS projects,
   CASE WHEN rule.tiers IS NULL THEN CASE tier.name WHEN 'REGISTERED' THEN 15 END ELSE (rule.tiers->tier.name->>'keepDays')::integer END AS keep_days
  FROM tier LEFT JOIN rule ON true
 ), added AS (
  SELECT coalesce(sum(projects),0) AS projects FROM public.cloud_project_pack WHERE owner_user_id=owner_id AND starts_at<=now() AND expires_at>now()
 ) SELECT jsonb_build_object(
  'tier',(SELECT name FROM terms ORDER BY CASE name WHEN 'TEAM_OEM' THEN 0 WHEN 'OEM' THEN 1 ELSE 2 END LIMIT 1),
  'limit',coalesce((SELECT project_limit FROM public.cloud_project_quota WHERE owner_user_id=owner_id),(SELECT max(projects) FROM terms))+(SELECT projects FROM added),
  'added',(SELECT projects FROM added),
  'keepDays',(SELECT CASE WHEN bool_or(keep_days IS NULL) THEN NULL ELSE max(keep_days) END FROM terms))
$$;

-- What the account page shows, and what may be bought now: nothing without OEM.
CREATE FUNCTION public.cloud_project_pack_state(owner_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH rule AS (
  SELECT r.content->'addOn' AS terms FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
  WHERE s.country_code='CN' AND s.rule_key='ACCOUNT_ACCESS'
 ), pack AS (
  SELECT p.*,EXISTS(SELECT 1 FROM public.cloud_project_pack n WHERE n.renews=p.order_id) AS renewed
  FROM public.cloud_project_pack p WHERE p.owner_user_id=owner_id AND p.expires_at>now()
 ) SELECT jsonb_build_object(
  'limit',terms->'limit','added',terms->'added','keepDays',terms->'keepDays',
  'used',(SELECT count(*) FROM public.cloud_project_current WHERE owner_user_id=owner_id AND available),
  'packs',(SELECT coalesce(jsonb_agg(jsonb_build_object('projects',projects,'startsAt',starts_at,'expiresAt',expires_at,'renewed',renewed)
    ORDER BY expires_at,order_id),'[]'::jsonb) FROM pack),
  'offer',CASE WHEN terms->>'tier' IN ('OEM','TEAM_OEM') THEN jsonb_build_object(
    'projects',coalesce((SELECT (terms->>'projects')::integer FROM rule),100),
    'yearlyPriceFen',coalesce((SELECT (terms->>'yearlyPriceFen')::integer FROM rule),9900)) END
 ) FROM (SELECT public.cloud_project_terms(owner_id) AS terms) mine
$$;

-- Called once in the transaction that records the payment. The number bought is part of the order's article.
CREATE FUNCTION public.cloud_project_pack_add(paid_order uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE o public.product_payment_order; article text[]; previous public.cloud_project_pack; start_at timestamptz;
BEGIN
 SELECT * INTO STRICT o FROM public.product_payment_order WHERE order_id=paid_order AND kind='PROJECT_PACK' AND state='FULFILLED';
 article:=regexp_match(o.sku,'^PROJECTS-([1-9][0-9]{0,4})(-RENEW)?$');
 IF article IS NULL THEN RAISE EXCEPTION 'CLOUD_PROJECT_PACK_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('cloud-project:' || o.user_id::text,0));
 IF article[2] IS NOT NULL THEN
  SELECT p.* INTO previous FROM public.cloud_project_pack p WHERE p.owner_user_id=o.user_id AND p.expires_at>o.paid_at
   AND NOT EXISTS(SELECT 1 FROM public.cloud_project_pack n WHERE n.renews=p.order_id) ORDER BY p.expires_at,p.order_id LIMIT 1;
 END IF;
 start_at:=coalesce(previous.expires_at,o.paid_at);
 INSERT INTO public.cloud_project_pack(order_id,owner_user_id,projects,starts_at,expires_at,renews)
 VALUES(o.order_id,o.user_id,article[1]::integer,start_at,
  (start_at AT TIME ZONE 'Asia/Shanghai'+interval '1 year') AT TIME ZONE 'Asia/Shanghai',previous.order_id);
END $$;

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
  CASE o.kind WHEN 'CASH_TOPUP' THEN '充值已到账' WHEN 'POINTS' THEN '源力点已到账' WHEN 'PROJECT_PACK' THEN '云端项目加购成功' ELSE '套餐已开通' END,
  CASE o.kind WHEN 'CASH_TOPUP' THEN '已存入账户余额' WHEN 'POINTS' THEN o.points||' 源力点已存入账户'
   WHEN 'PROJECT_PACK' THEN '加购的云端项目数量已生效' WHEN 'TEAM' THEN '团队 OEM 版已开通' WHEN 'PERSONAL_MONTHLY' THEN '个人 OEM 版（按月）已开通' ELSE '个人 OEM 版已开通' END,
  o.amount_fen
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

-- The published rule and a waiting draft get the new numbers; a team limit somebody already changed stays.
CREATE FUNCTION pg_temp.with_add_on(content jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN content#>'{tiers,TEAM_OEM}'='{"projects":100,"keepDays":null}'::jsonb
   THEN jsonb_set(content,'{tiers,TEAM_OEM,projects}','300') ELSE content END
  ||jsonb_build_object('addOn',coalesce(content->'addOn','{"projects":100,"yearlyPriceFen":9900}'::jsonb))
$$;
INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content,note)
SELECT s.country_code,s.rule_key,(SELECT max(x.published_revision)+1 FROM public.calculation_rule_release x WHERE x.country_code=s.country_code AND x.rule_key=s.rule_key),
 pg_temp.with_add_on(r.content),'团队 OEM 用户 300 个项目，超出后可以加购'
FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
WHERE s.rule_key='ACCOUNT_ACCESS';
UPDATE public.calculation_rule_state s SET revision=revision+1,updated_at=now(),draft=pg_temp.with_add_on(draft),
 published_revision=(SELECT max(x.published_revision) FROM public.calculation_rule_release x WHERE x.country_code=s.country_code AND x.rule_key=s.rule_key)
WHERE s.rule_key='ACCOUNT_ACCESS' AND s.published_revision IS NOT NULL;

ALTER TABLE public.cloud_project_pack OWNER TO yhcpower_app;
ALTER FUNCTION public.cloud_project_pack_state(uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.cloud_project_pack_add(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON public.cloud_project_pack FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cloud_project_pack_state(uuid),public.cloud_project_pack_add(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cloud_project_pack_state(uuid),public.cloud_project_pack_add(uuid) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000150_cloud_project_packs');
COMMIT;
