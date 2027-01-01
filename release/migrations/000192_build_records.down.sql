BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.product_payment_order WHERE kind='SPACE_PACK') THEN
  RAISE EXCEPTION 'Refusing to remove room for files that was paid for';
 END IF;
END $$;
DROP TRIGGER build_file_keep_paid ON public.product_oem_entitlement;
DROP TRIGGER build_file_keep_paid ON public.calculation_rule_state;
DROP FUNCTION public.build_file_keep_paid();
DROP FUNCTION public.build_file_keep(uuid);
DROP FUNCTION public.build_space_state(uuid),public.build_space_used(uuid),public.build_space_terms(uuid),public.build_space_pack_add(uuid);
DROP TABLE public.build_space_pack;
DROP TABLE public.build_file;
DROP TABLE public.build_step;
DROP TABLE public.build_template;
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
ALTER TABLE public.product_payment_order DROP CONSTRAINT product_payment_order_kind_check;
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_kind_check
 CHECK(kind IN ('POINTS','PERSONAL','TEAM','PERSONAL_MONTHLY','CASH_TOPUP','PROJECT_PACK'));
-- The program before knows no buildFiles in the access rule.
UPDATE public.calculation_rule_release SET content=content-'buildFiles' WHERE rule_key='ACCOUNT_ACCESS' AND content ? 'buildFiles';
UPDATE public.calculation_rule_state SET draft=draft-'buildFiles',revision=revision+1 WHERE rule_key='ACCOUNT_ACCESS' AND draft ? 'buildFiles';
DELETE FROM public.schema_migration WHERE version='000192_build_records';
COMMIT;
