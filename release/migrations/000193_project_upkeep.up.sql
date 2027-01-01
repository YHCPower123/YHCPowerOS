BEGIN;
-- What happens to a project after it was built. Records only.
-- 运维工单: something to do at a running project. Its content is one or more steps of the kind that 工程记录 has, in the
-- same table, so the form, the photos, the room for files, clearing and confirming are the same thing.
-- How far a work order is follows from its steps and is stored nowhere else.
CREATE TABLE public.work_order (
 work_order_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('INSPECT','CLEAN','REPAIR','OTHER')),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 60),
 planned_on date,
 assigned_to uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,work_order_id)
);
CREATE INDEX work_order_person ON public.work_order(assigned_to) WHERE assigned_to IS NOT NULL;
ALTER TABLE public.work_order OWNER TO yhcpower_app;
REVOKE ALL ON public.work_order FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT ON public.work_order TO yhcpower_runtime;
GRANT UPDATE(kind,title,planned_on,assigned_to,updated_at) ON public.work_order TO yhcpower_runtime;
-- NULL: a step of the 工程记录 itself. A step belongs to an order of its own project.
ALTER TABLE public.build_step ADD COLUMN work_order_id uuid;
ALTER TABLE public.build_step ADD CONSTRAINT build_step_work_order FOREIGN KEY(project_id,work_order_id) REFERENCES public.work_order(project_id,work_order_id) ON DELETE CASCADE;
ALTER TABLE public.build_step DROP CONSTRAINT build_step_project_id_position_key;
ALTER TABLE public.build_step ADD CONSTRAINT build_step_place UNIQUE NULLS NOT DISTINCT(project_id,work_order_id,position) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE public.build_template ADD COLUMN use text NOT NULL DEFAULT 'BUILD' CHECK(use IN ('BUILD','ORDER'));
-- The first templates for work orders; they are changed in the admin.
INSERT INTO public.build_template(use,kind,name,steps)
SELECT 'ORDER',v.kind,v.name,v.steps::jsonb FROM (VALUES
 ('MIXED','例行巡检','[{"name": "外观检查", "hint": "组件、支架、线缆和箱体有没有破损、松动、锈蚀", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "处理人", "type": "TEXT"}, {"label": "发现的问题", "type": "TEXT"}]}, {"name": "设备运行检查", "hint": "逆变器、储能柜、变压器有没有告警和异常声响", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "处理人", "type": "TEXT"}, {"label": "告警内容", "type": "TEXT"}]}, {"name": "巡检结论", "hint": "", "mark": null, "photos": false, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "处理人", "type": "TEXT"}, {"label": "需要处理的事项", "type": "TEXT"}]}]'),
 ('MIXED','组件清洗','[{"name": "清洗前", "hint": "拍下清洗前的样子", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "处理人", "type": "TEXT"}, {"label": "脏污情况", "type": "TEXT"}]}, {"name": "清洗后", "hint": "拍下清洗后的样子", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "处理人", "type": "TEXT"}, {"label": "清洗块数", "type": "NUMBER"}, {"label": "情况说明", "type": "TEXT"}]}]'),
 ('MIXED','故障维修','[{"name": "现场查看", "hint": "拍下故障的位置和设备铭牌", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "处理人", "type": "TEXT"}, {"label": "故障现象", "type": "TEXT"}, {"label": "原因判断", "type": "TEXT"}]}, {"name": "处理和恢复", "hint": "", "mark": null, "photos": true, "fields": [{"label": "完成日期", "type": "DATE"}, {"label": "处理人", "type": "TEXT"}, {"label": "处理办法", "type": "TEXT"}, {"label": "更换的部件", "type": "TEXT"}, {"label": "是否恢复运行", "type": "TEXT"}]}]')) v(kind,name,steps)
WHERE NOT EXISTS(SELECT 1 FROM public.build_template t WHERE t.team_id IS NULL AND t.name=v.name);
-- 退役: nothing is written any more, everything can be read. The owner can take it back.
ALTER TABLE public.platform_project ADD COLUMN retired_on date, ADD COLUMN retired_reason text NOT NULL DEFAULT '' CHECK(length(retired_reason)<=200);
-- 转让: a code that works once, for a week. Only its fingerprint is kept. The accepted ones are the log.
CREATE TABLE public.project_transfer (
 transfer_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 code_sha256 text NOT NULL UNIQUE CHECK(code_sha256 ~ '^[0-9a-f]{64}$'),
 from_user uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 to_user uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 -- What the project was called at that moment: later changes are no business of the one who gave it away.
 project_name text, accepted_at timestamptz,
 CHECK((accepted_at IS NULL)=(project_name IS NULL))
);
CREATE UNIQUE INDEX project_transfer_open ON public.project_transfer(project_id) WHERE accepted_at IS NULL;
CREATE INDEX project_transfer_people ON public.project_transfer(from_user,to_user) WHERE accepted_at IS NOT NULL;
CREATE VIEW public.project_transfer_log AS
 SELECT t.transfer_id,t.from_user,t.to_user,t.project_name,p.project_code,t.accepted_at,f.display_name AS from_name,r.display_name AS to_name
 FROM public.project_transfer t JOIN public.platform_project p USING(project_id)
 LEFT JOIN public.product_user_account f ON f.user_id=t.from_user LEFT JOIN public.product_user_account r ON r.user_id=t.to_user WHERE t.accepted_at IS NOT NULL;
-- 设备和质保: what was delivered. A list to read, not linked to the measuring system.
CREATE TABLE public.project_device (
 device_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('MODULE','INVERTER','STORAGE','TRANSFORMER','OTHER')),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 60),
 brand text NOT NULL DEFAULT '' CHECK(length(brand)<=60),
 model text NOT NULL DEFAULT '' CHECK(length(model)<=60),
 serials text[] NOT NULL DEFAULT '{}' CHECK(cardinality(serials)<=2000),
 quantity integer NOT NULL DEFAULT 1 CHECK(quantity>0),
 delivered_on date, warranty_until date, warranty_handled_on date,
 note text NOT NULL DEFAULT '' CHECK(length(note)<=300),
 created_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX project_device_project ON public.project_device(project_id);
CREATE INDEX project_device_warranty ON public.project_device(warranty_until) WHERE warranty_until IS NOT NULL AND warranty_handled_on IS NULL;
-- 到期提醒: a day that must not be missed.
CREATE TABLE public.project_due_date (
 due_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('FILING','PERMIT','INSURANCE','WARRANTY','GREEN','CONTRACT','OTHER')),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 60),
 due_on date NOT NULL, days_before integer NOT NULL DEFAULT 30 CHECK(days_before BETWEEN 0 AND 365), handled_on date,
 created_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX project_due_date_project ON public.project_due_date(project_id);
CREATE INDEX project_due_date_open ON public.project_due_date(due_on) WHERE handled_on IS NULL;
-- Everything to watch. The end of a warranty comes from the device and is watched 30 days before.
CREATE VIEW public.project_due_item AS
 SELECT due_id AS item_id,false AS device,project_id,kind,title,due_on,days_before,handled_on,created_by FROM public.project_due_date
 UNION ALL
 SELECT device_id,true,project_id,'WARRANTY',name,warranty_until,30,warranty_handled_on,created_by FROM public.project_device WHERE warranty_until IS NOT NULL;
-- What was told already. Another day for the same item is told again.
CREATE TABLE public.project_due_sent (
 item_id uuid NOT NULL, due_on date NOT NULL, moment text NOT NULL CHECK(moment IN ('SOON','DAY')), sent_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(item_id,due_on,moment)
);
CREATE TABLE public.project_due_job (only_one boolean PRIMARY KEY DEFAULT true CHECK(only_one), last_day date NOT NULL);
INSERT INTO public.project_due_job(last_day) VALUES('2000-01-01');
-- Once a day from 9 o'clock in China: tells the owner of a project, and who manages its team, what begins to be close and what ends today.
-- Several processes may call it at any time; the row of the job lets one of them do the day. One message for all that is new to a person.
CREATE FUNCTION public.project_due_remind(_at timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE clock timestamp := _at AT TIME ZONE 'Asia/Shanghai'; today date := clock::date; total integer;
BEGIN
 IF extract(hour FROM clock)<9 THEN RETURN 0; END IF;
 UPDATE public.project_due_job SET last_day=today WHERE last_day<today;
 IF NOT FOUND THEN RETURN 0; END IF;
 DELETE FROM public.project_due_sent WHERE due_on<today-400;
 WITH fresh AS (
  INSERT INTO public.project_due_sent(item_id,due_on,moment)
  -- A server that stood still for some days still tells what ended meanwhile.
  SELECT i.item_id,i.due_on,CASE WHEN i.due_on<=today THEN 'DAY' ELSE 'SOON' END FROM public.project_due_item i
   JOIN public.platform_project a ON a.project_id=i.project_id AND a.retired_on IS NULL
   WHERE i.handled_on IS NULL AND i.due_on>=today-3 AND i.due_on-i.days_before<=today
  ON CONFLICT DO NOTHING RETURNING item_id,due_on,moment
 ), told AS (
  SELECT w.user_id,f.moment,count(*) AS n,
   (array_agg(p.name||'：'||i.title ORDER BY i.due_on,i.title))[1] AS what,(array_agg(i.kind ORDER BY i.due_on,i.title))[1] AS kind,min(i.due_on) AS first_day
  FROM fresh f JOIN public.project_due_item i ON i.item_id=f.item_id JOIN public.platform_project p ON p.project_id=i.project_id
  JOIN public.product_mini_member w ON w.user_id=p.owner_user_id
   OR EXISTS(SELECT 1 FROM public.team_member m WHERE m.user_id=w.user_id AND m.team_id=p.team_id AND m.role IN ('OWNER','ADMIN'))
  WHERE NOT p.sample GROUP BY 1,2
 )
 INSERT INTO public.user_message(user_id,topic,event_key,title,detail)
 SELECT t.user_id,'project','due:'||t.moment||':'||today,
  CASE WHEN t.n>1 THEN t.n||' 项' ELSE CASE t.kind WHEN 'FILING' THEN '备案' WHEN 'PERMIT' THEN '许可证' WHEN 'INSURANCE' THEN '保险' WHEN 'WARRANTY' THEN '质保' WHEN 'GREEN' THEN '绿证' WHEN 'CONTRACT' THEN '合同' ELSE '事项' END END
   ||CASE WHEN t.moment='SOON' THEN '即将到期' ELSE '已到期' END,
  to_char(t.first_day,'FMMM"月"FMDD"日"')||'，'||t.what||CASE WHEN t.n>1 THEN '等 '||t.n||' 项' ELSE '' END
 FROM told t ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS total=ROW_COUNT;
 RETURN total;
END $$;
DO $$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['project_device','project_due_date','project_due_sent','project_due_job','project_due_item','project_transfer','project_transfer_log'] LOOP
  EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',name);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,yhcpower_runtime',name);
 END LOOP;
END $$;
ALTER FUNCTION public.project_due_remind(timestamptz) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.project_due_remind(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.project_due_remind(timestamptz) TO yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.project_device,public.project_due_date TO yhcpower_runtime;
GRANT SELECT ON public.project_due_item,public.project_transfer_log TO yhcpower_runtime;
GRANT SELECT,INSERT,DELETE ON public.project_transfer TO yhcpower_runtime;
GRANT UPDATE(to_user,project_name,accepted_at) ON public.project_transfer TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000193_project_upkeep');
COMMIT;
