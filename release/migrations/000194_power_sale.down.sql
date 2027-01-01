BEGIN;
-- Bills and receipts have no other copy.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.sale_agreement) OR EXISTS(SELECT 1 FROM public.sale_party) THEN RAISE EXCEPTION 'SALE_RECORDS_EXIST'; END IF;
END $$;
CREATE OR REPLACE VIEW public.project_due_item AS
 SELECT due_id AS item_id,false AS device,project_id,kind,title,due_on,days_before,handled_on,created_by FROM public.project_due_date
 UNION ALL
 SELECT device_id,true,project_id,'WARRANTY',name,warranty_until,30,warranty_handled_on,created_by FROM public.project_device WHERE warranty_until IS NOT NULL;
CREATE OR REPLACE FUNCTION public.project_due_remind(_at timestamptz DEFAULT now()) RETURNS integer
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
DROP TABLE public.sale_payout,public.sale_due,public.sale_share,public.sale_party,public.sale_receipt,public.sale_bill_event,public.sale_bill,public.sale_agreement;
DROP FUNCTION public.sale_bill_fixed();
DELETE FROM public.schema_migration WHERE version='000194_power_sale';
COMMIT;
