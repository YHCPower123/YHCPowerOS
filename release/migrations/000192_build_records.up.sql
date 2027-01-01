BEGIN;
-- 工程记录: what was signed and done while a project was built. Records only: the form of every step, photos from
-- the site and files. A list of steps comes from a template; a team may keep its own templates and its own forms.
-- No entry is ever deleted: a wrong photo or file is marked void and stays. The content on the server is a copy on its way
-- to the user's own computer; it is cleared after the days of the account rule, and the entry stays as the proof.
CREATE TABLE public.build_template (
 template_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 -- NULL: a template of the platform, kept in the admin. Otherwise the team's own.
 team_id uuid REFERENCES public.team(team_id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('CI','GROUND','WIND','STORAGE','CHARGING','HOUSEHOLD','MIXED')),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 40),
 -- [{name,hint,mark,photos,fields:[{label,type}]}]; mark SIGN is the signing, GRID the day the project went on the grid.
 steps jsonb NOT NULL CHECK(jsonb_typeof(steps)='array' AND jsonb_array_length(steps) BETWEEN 1 AND 40),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX build_template_name ON public.build_template(coalesce(team_id,'00000000-0000-0000-0000-000000000000'::uuid),name);
-- The list of one project: a copy of the template as it was on the day the work began.
CREATE TABLE public.build_step (
 step_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 position integer NOT NULL CHECK(position BETWEEN 1 AND 200),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 40),
 hint text NOT NULL DEFAULT '' CHECK(length(hint)<=200),
 mark text CHECK(mark IN ('SIGN','GRID')),
 photos boolean NOT NULL DEFAULT true,
 fields jsonb NOT NULL DEFAULT '[]',
 answers jsonb NOT NULL DEFAULT '{}',
 note text NOT NULL DEFAULT '' CHECK(length(note)<=1000),
 state text NOT NULL DEFAULT 'TODO' CHECK(state IN ('TODO','DOING','DONE')),
 done_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 done_at timestamptz,
 -- The owner of the project or who manages its team says that the step is in order.
 confirmed_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 confirmed_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,position) DEFERRABLE INITIALLY DEFERRED,
 CHECK((state='DONE')=(done_at IS NOT NULL)), CHECK(confirmed_at IS NULL OR state='DONE')
);
CREATE TABLE public.build_file (
 file_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 step_id uuid NOT NULL REFERENCES public.build_step(step_id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('PHOTO','FILE','SIGNED')),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 mime text NOT NULL CHECK(length(mime) BETWEEN 3 AND 100),
 -- How large a file may be is decided by the program (build_records/limits.py); this is only the outermost bound.
 bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 104857600),
 sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 -- The content is not in the database: DISK is the folder on the data disk, otherwise region/bucket. It is named by sha256.
 place text NOT NULL CHECK(place='DISK' OR place ~ '^[a-z0-9-]{2,40}/[a-z0-9-]{3,63}$'),
 -- The day after which the content is cleared. NULL: never. See build_file_keep.
 keep_until timestamptz, content_gone_at timestamptz,
 -- Where and when a photo was taken, as the phone says.
 taken_at timestamptz, longitude numeric(9,6), latitude numeric(8,6),
 uploaded_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 uploaded_at timestamptz NOT NULL DEFAULT now(),
 void_at timestamptz, void_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL
);
CREATE INDEX build_file_step ON public.build_file(step_id,uploaded_at);
CREATE INDEX build_file_content ON public.build_file(place,sha256) WHERE content_gone_at IS NULL;
CREATE INDEX build_file_due ON public.build_file(keep_until) WHERE content_gone_at IS NULL AND keep_until IS NOT NULL;
ALTER TABLE public.build_template OWNER TO yhcpower_app;
ALTER TABLE public.build_step OWNER TO yhcpower_app;
ALTER TABLE public.build_file OWNER TO yhcpower_app;
REVOKE ALL ON public.build_template,public.build_step,public.build_file FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.build_template TO yhcpower_runtime;
GRANT SELECT,INSERT ON public.build_step,public.build_file TO yhcpower_runtime;
GRANT UPDATE(position,name,hint,answers,note,state,done_by,done_at,confirmed_by,confirmed_at,updated_at) ON public.build_step TO yhcpower_runtime;
GRANT UPDATE(void_at,void_by,content_gone_at) ON public.build_file TO yhcpower_runtime;
ALTER TABLE public.product_payment_order DROP CONSTRAINT product_payment_order_kind_check;
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_kind_check
 CHECK(kind IN ('POINTS','PERSONAL','TEAM','PERSONAL_MONTHLY','CASH_TOPUP','PROJECT_PACK','SPACE_PACK'));

-- More room for the files of 工程记录, bought for a year at a time like more cloud projects (cloud_project_pack).
CREATE TABLE public.build_space_pack (
 order_id uuid PRIMARY KEY REFERENCES public.product_payment_order(order_id),
 owner_user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
 gb integer NOT NULL CHECK(gb BETWEEN 1 AND 1000),
 starts_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 renews uuid UNIQUE REFERENCES public.build_space_pack(order_id),
 CHECK(expires_at>starts_at)
);
CREATE INDEX build_space_pack_by_owner ON public.build_space_pack(owner_user_id,expires_at);

-- The room of one account, for its own projects and those that are shared with the team it owns. The numbers are in the
-- access rule (buildFiles); without them those of account_access/models.py count. Paid room has no days.
CREATE FUNCTION public.build_space_terms(owner_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH rule AS (
  SELECT (SELECT r.content->'buildFiles' FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
   WHERE s.country_code='CN' AND s.rule_key='ACCOUNT_ACCESS') AS terms
 ), cloud AS (SELECT public.cloud_project_terms(owner_id) AS terms), room AS (
  SELECT cloud.terms->>'tier' AS tier,cloud.terms->>'keepDays' AS days,coalesce((rule.terms->>'fileMb')::bigint,6)*1048576 AS file,
   coalesce((rule.terms->'spaceMb'->>(cloud.terms->>'tier'))::bigint,CASE cloud.terms->>'tier' WHEN 'REGISTERED' THEN 100 WHEN 'OEM' THEN 1024 ELSE 5120 END)*1048576 AS base,
   (SELECT coalesce(sum(gb),0)::bigint*1073741824 FROM public.build_space_pack WHERE owner_user_id=owner_id AND starts_at<=now() AND expires_at>now()) AS added
  FROM rule,cloud
 ) SELECT jsonb_build_object('tier',tier,'fileBytes',file,'mostBytes',base+added,'addedBytes',added,'keepDays',CASE WHEN added=0 THEN days::integer END) FROM room
$$;
-- What is still on the server and counts in that room.
CREATE FUNCTION public.build_space_used(owner_id uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(sum(f.bytes),0)::bigint FROM public.build_file f JOIN public.build_step s USING(step_id) JOIN public.platform_project p USING(project_id)
 LEFT JOIN public.team t ON t.team_id=p.team_id WHERE f.content_gone_at IS NULL AND coalesce(t.owner_user_id,p.owner_user_id)=owner_id
$$;
-- What the account page shows, and what may be bought.
CREATE FUNCTION public.build_space_state(owner_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH rule AS (
  SELECT r.content->'buildFiles'->'addOn' AS terms FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
  WHERE s.country_code='CN' AND s.rule_key='ACCOUNT_ACCESS'
 ), pack AS (
  SELECT p.*,EXISTS(SELECT 1 FROM public.build_space_pack n WHERE n.renews=p.order_id) AS renewed
  FROM public.build_space_pack p WHERE p.owner_user_id=owner_id AND p.expires_at>now()
 ) SELECT public.build_space_terms(owner_id)||jsonb_build_object('usedBytes',public.build_space_used(owner_id),
  'packs',(SELECT coalesce(jsonb_agg(jsonb_build_object('gb',gb,'startsAt',starts_at,'expiresAt',expires_at,'renewed',renewed) ORDER BY expires_at,order_id),'[]'::jsonb) FROM pack),
  'offer',jsonb_build_object('gb',coalesce((SELECT (terms->>'gb')::integer FROM rule),10),'yearlyPriceFen',coalesce((SELECT (terms->>'yearlyPriceFen')::integer FROM rule),9900)))
$$;

-- The rule of the cloud projects: whoever has paid room (OEM, team, a pack; no number of days) keeps what is still on
-- the server at that moment, for good. When the membership or the pack ends nothing gets a day again; only what is sent afterwards has one.
-- The account that counts is that of the owner of the team, otherwise of the project. payer NULL: every account.
CREATE FUNCTION public.build_file_keep(payer uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH waiting AS (
  SELECT f.file_id,coalesce(t.owner_user_id,p.owner_user_id) AS account FROM public.build_file f JOIN public.build_step s USING(step_id)
  JOIN public.platform_project p USING(project_id) LEFT JOIN public.team t ON t.team_id=p.team_id
  WHERE f.keep_until IS NOT NULL AND f.content_gone_at IS NULL
 ), kept AS (
  SELECT account FROM (SELECT DISTINCT account FROM waiting WHERE payer IS NULL OR account=payer) accounts
  WHERE public.build_space_terms(account)->>'keepDays' IS NULL
 ) UPDATE public.build_file f SET keep_until=NULL FROM waiting JOIN kept USING(account) WHERE f.file_id=waiting.file_id AND f.content_gone_at IS NULL
$$;
CREATE FUNCTION public.build_file_keep_paid() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='product_oem_entitlement' THEN PERFORM public.build_file_keep(NEW.administrator_id);
 ELSE PERFORM public.build_file_keep(NULL); END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER build_file_keep_paid AFTER INSERT OR UPDATE ON public.product_oem_entitlement
FOR EACH ROW EXECUTE FUNCTION public.build_file_keep_paid();
CREATE TRIGGER build_file_keep_paid AFTER UPDATE OF published_revision ON public.calculation_rule_state
FOR EACH ROW WHEN (NEW.rule_key='ACCOUNT_ACCESS' AND NEW.published_revision IS DISTINCT FROM OLD.published_revision)
EXECUTE FUNCTION public.build_file_keep_paid();
ALTER FUNCTION public.build_file_keep(uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.build_file_keep_paid() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.build_file_keep(uuid),public.build_file_keep_paid() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.build_file_keep(uuid) TO yhcpower_runtime;
-- Called once in the transaction that records the payment. The size bought is part of the order's article.
CREATE FUNCTION public.build_space_pack_add(paid_order uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE o public.product_payment_order; article text[]; previous public.build_space_pack; start_at timestamptz;
BEGIN
 SELECT * INTO STRICT o FROM public.product_payment_order WHERE order_id=paid_order AND kind='SPACE_PACK' AND state='FULFILLED';
 article:=regexp_match(o.sku,'^SPACE-([1-9][0-9]{0,3})(-RENEW)?$');
 IF article IS NULL THEN RAISE EXCEPTION 'BUILD_SPACE_PACK_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('build-space:' || o.user_id::text,0));
 IF article[2] IS NOT NULL THEN
  SELECT p.* INTO previous FROM public.build_space_pack p WHERE p.owner_user_id=o.user_id AND p.expires_at>o.paid_at
   AND NOT EXISTS(SELECT 1 FROM public.build_space_pack n WHERE n.renews=p.order_id) ORDER BY p.expires_at,p.order_id LIMIT 1;
 END IF;
 start_at:=coalesce(previous.expires_at,o.paid_at);
 INSERT INTO public.build_space_pack(order_id,owner_user_id,gb,starts_at,expires_at,renews)
 VALUES(o.order_id,o.user_id,article[1]::integer,start_at,
  (start_at AT TIME ZONE 'Asia/Shanghai'+interval '1 year') AT TIME ZONE 'Asia/Shanghai',previous.order_id);
 PERFORM public.build_file_keep(o.user_id);
END $$;
ALTER FUNCTION public.build_space_terms(uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.build_space_used(uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.build_space_state(uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.build_space_pack_add(uuid) OWNER TO yhcpower_app;
ALTER TABLE public.build_space_pack OWNER TO yhcpower_app;
REVOKE ALL ON public.build_space_pack FROM PUBLIC,yhcpower_runtime;
REVOKE ALL ON FUNCTION public.build_space_terms(uuid),public.build_space_used(uuid),public.build_space_state(uuid),public.build_space_pack_add(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.build_space_terms(uuid),public.build_space_used(uuid),public.build_space_state(uuid),public.build_space_pack_add(uuid) TO yhcpower_runtime;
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
  CASE o.kind WHEN 'CASH_TOPUP' THEN '充值已到账' WHEN 'POINTS' THEN '源力点已到账' WHEN 'PROJECT_PACK' THEN '云端项目加购成功' WHEN 'SPACE_PACK' THEN '文件空间购买成功' ELSE '套餐已开通' END END,
  CASE o.kind WHEN 'CASH_TOPUP' THEN '已存入账户余额' WHEN 'POINTS' THEN o.points||' 源力点已存入账户'
   WHEN 'PROJECT_PACK' THEN '加购的云端项目数量已生效' WHEN 'SPACE_PACK' THEN '购买的工程记录空间已生效' WHEN 'TEAM' THEN '团队 OEM 版已开通' WHEN 'PERSONAL_MONTHLY' THEN '个人 OEM 版（按月）已开通' ELSE '个人 OEM 版已开通' END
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
-- The first templates of the platform; they are changed in the admin.
INSERT INTO public.build_template(kind,name,steps) VALUES
 ('CI','工商业光伏','[{"name": "合同签署", "hint": "上传双方签字盖章后的合同扫描件或照片", "mark": "SIGN", "photos": false, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "现场复勘", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "备案与接入批复", "hint": "上传备案证明和电网的接入批复", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "设备到货验收", "hint": "拍下铭牌和序列号", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "支架与基础施工", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "组件安装", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "电气安装", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "调试与自检", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "并网验收", "hint": "上传验收单和并网当天的电表照片", "mark": "GRID", "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "竣工移交", "hint": "上传竣工资料和设备清单", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}]'::jsonb),
 ('HOUSEHOLD','户用光伏','[{"name": "合同签署", "hint": "上传双方签字盖章后的合同扫描件或照片", "mark": "SIGN", "photos": false, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "现场勘察", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "备案与并网申请", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "设备到货", "hint": "拍下铭牌和序列号", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "支架与组件安装", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "电气接线", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "调试", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "并网验收", "hint": "上传验收单和并网当天的电表照片", "mark": "GRID", "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "交付用户", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}]'::jsonb),
 ('STORAGE','储能','[{"name": "合同签署", "hint": "上传双方签字盖章后的合同扫描件或照片", "mark": "SIGN", "photos": false, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "现场复勘", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "备案与接入批复", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "设备到货验收", "hint": "拍下铭牌和序列号", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "基础施工", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "设备就位", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "电气与消防安装", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "调试", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "并网验收", "hint": "上传验收单和并网当天的电表照片", "mark": "GRID", "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "竣工移交", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}]'::jsonb),
 ('WIND','风电','[{"name": "合同签署", "hint": "上传双方签字盖章后的合同扫描件或照片", "mark": "SIGN", "photos": false, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "现场复勘", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "核准与接入批复", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "道路与基础施工", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "设备到货验收", "hint": "拍下铭牌和序列号", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "吊装", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "电气安装", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "调试", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "并网验收", "hint": "上传验收单和并网当天的电表照片", "mark": "GRID", "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}, {"name": "竣工移交", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "现场负责人", "type": "TEXT"}, {"label": "情况说明", "type": "TEXT"}]}]'::jsonb);
INSERT INTO public.schema_migration(version) VALUES('000192_build_records');
COMMIT;
