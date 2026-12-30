BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.product_payment_order WHERE kind='PROJECT_PACK') THEN
  RAISE EXCEPTION 'Refusing to remove cloud projects that were paid for';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.cloud_project_terms(owner_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH rule AS (
  SELECT r.content->'tiers' AS tiers FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
  WHERE s.country_code='CN' AND s.rule_key='ACCOUNT_ACCESS'
 ), tier AS (
  SELECT 'REGISTERED' AS name UNION
  SELECT CASE edition WHEN 'TEAM' THEN 'TEAM_OEM' ELSE 'OEM' END FROM public.product_oem_active_entitlement WHERE administrator_id=owner_id
 ), terms AS (
  SELECT tier.name,coalesce((rule.tiers->tier.name->>'projects')::integer,CASE tier.name WHEN 'REGISTERED' THEN 10 ELSE 100 END) AS projects,
   CASE WHEN rule.tiers IS NULL THEN CASE tier.name WHEN 'REGISTERED' THEN 15 END ELSE (rule.tiers->tier.name->>'keepDays')::integer END AS keep_days
  FROM tier LEFT JOIN rule ON true
 ) SELECT jsonb_build_object(
  'tier',(SELECT name FROM terms ORDER BY CASE name WHEN 'TEAM_OEM' THEN 0 WHEN 'OEM' THEN 1 ELSE 2 END LIMIT 1),
  'limit',coalesce((SELECT project_limit FROM public.cloud_project_quota WHERE owner_user_id=owner_id),(SELECT max(projects) FROM terms)),
  'keepDays',(SELECT CASE WHEN bool_or(keep_days IS NULL) THEN NULL ELSE max(keep_days) END FROM terms))
$$;
DROP FUNCTION public.cloud_project_pack_state(uuid),public.cloud_project_pack_add(uuid);
DROP TABLE public.cloud_project_pack;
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
  CASE o.kind WHEN 'CASH_TOPUP' THEN '充值已到账' WHEN 'POINTS' THEN '源力点已到账' ELSE '套餐已开通' END,
  CASE o.kind WHEN 'CASH_TOPUP' THEN '已存入账户余额' WHEN 'POINTS' THEN o.points||' 源力点已存入账户'
   WHEN 'TEAM' THEN '团队 OEM 版已开通' WHEN 'PERSONAL_MONTHLY' THEN '个人 OEM 版（按月）已开通' ELSE '个人 OEM 版已开通' END,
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
ALTER TABLE public.product_payment_order DROP CONSTRAINT product_payment_order_kind_check;
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_kind_check
 CHECK(kind IN ('POINTS','PERSONAL','TEAM','PERSONAL_MONTHLY','CASH_TOPUP'));
-- The rule goes back to the version before, unless it was changed since.
UPDATE public.calculation_rule_state s SET revision=s.revision+1,updated_at=now(),draft=s.draft-'addOn',published_revision=s.published_revision-1
FROM public.calculation_rule_release r WHERE r.country_code=s.country_code AND r.rule_key=s.rule_key AND r.published_revision=s.published_revision
 AND s.rule_key='ACCOUNT_ACCESS' AND r.published_by IS NULL AND r.content ? 'addOn' AND r.published_revision>1;
DELETE FROM public.calculation_rule_release r USING public.calculation_rule_state s
WHERE r.rule_key='ACCOUNT_ACCESS' AND s.rule_key=r.rule_key AND s.country_code=r.country_code AND r.published_revision=s.published_revision+1 AND r.published_by IS NULL;
DELETE FROM public.schema_migration WHERE version='000150_cloud_project_packs';
COMMIT;
