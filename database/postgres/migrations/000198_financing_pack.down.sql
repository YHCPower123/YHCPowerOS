BEGIN;
-- Codes that people were given, contracts and what owners registered have no other copy, so this stops while there are any. Otherwise as before 000198.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.financing_pack) OR EXISTS(SELECT 1 FROM public.data_service_contract) OR EXISTS(SELECT 1 FROM public.green_file)
  OR EXISTS(SELECT 1 FROM public.power_green_use WHERE by_owner OR void_at IS NOT NULL OR kind NOT IN ('CERT_SOLD','CERT_USED')) THEN RAISE EXCEPTION 'FINANCING_RECORDS_EXIST'; END IF;
END $$;
DROP VIEW public.project_due_item;
CREATE OR REPLACE VIEW public.project_due_item AS
 SELECT due_id AS item_id,false AS device,project_id,kind,title,due_on,days_before,handled_on,created_by FROM public.project_due_date
 UNION ALL
 SELECT device_id,true,project_id,'WARRANTY',name,warranty_until,30,warranty_handled_on,created_by FROM public.project_device WHERE warranty_until IS NOT NULL
 UNION ALL
 SELECT b.bill_id,false,b.project_id,'BILL',to_char(b.month,'YYYY"年"FMMM"月"')||'电费未收齐',b.due_on,0,NULL::date,NULL::uuid FROM public.sale_bill b
  WHERE b.state IN ('ISSUED','CONFIRMED','DISPUTED') AND b.total_fen>coalesce((SELECT sum(r.amount_fen) FROM public.sale_receipt r WHERE r.bill_id=b.bill_id),0);
ALTER VIEW public.project_due_item OWNER TO yhcpower_app;
REVOKE ALL ON public.project_due_item FROM PUBLIC,yhcpower_runtime;
GRANT SELECT ON public.project_due_item TO yhcpower_runtime;
CREATE OR REPLACE VIEW public.kept_file AS
 SELECT place,sha256,bytes,content_gone_at FROM public.build_file UNION ALL SELECT place,sha256,bytes,content_gone_at FROM public.hall_file
 UNION ALL SELECT place,sha256,bytes,content_gone_at FROM public.team_article_file;
CREATE OR REPLACE FUNCTION public.build_space_used(owner_id uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT (SELECT coalesce(sum(f.bytes),0)::bigint FROM public.build_file f JOIN public.build_step s USING(step_id) JOIN public.platform_project p USING(project_id)
  LEFT JOIN public.team t ON t.team_id=p.team_id WHERE f.content_gone_at IS NULL AND coalesce(t.owner_user_id,p.owner_user_id)=owner_id)
 +(SELECT coalesce(sum(bytes),0)::bigint FROM public.hall_file WHERE content_gone_at IS NULL AND account_id=owner_id)
 +(SELECT coalesce(sum(bytes),0)::bigint FROM public.team_article_file WHERE void_at IS NULL AND account_id=owner_id)
$$;
CREATE OR REPLACE FUNCTION public.build_file_keep(payer uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH waiting AS (
  SELECT f.file_id,coalesce(t.owner_user_id,p.owner_user_id) AS account FROM public.build_file f JOIN public.build_step s USING(step_id)
  JOIN public.platform_project p USING(project_id) LEFT JOIN public.team t ON t.team_id=p.team_id
  WHERE f.keep_until IS NOT NULL AND f.content_gone_at IS NULL
  UNION ALL SELECT file_id,account_id FROM public.hall_file WHERE keep_until IS NOT NULL AND content_gone_at IS NULL
 ), kept AS (
  SELECT account FROM (SELECT DISTINCT account FROM waiting WHERE payer IS NULL OR account=payer) accounts
  WHERE public.build_space_terms(account)->>'keepDays' IS NULL
 ), hall AS (
  UPDATE public.hall_file f SET keep_until=NULL FROM waiting JOIN kept USING(account) WHERE f.file_id=waiting.file_id AND f.content_gone_at IS NULL
 ) UPDATE public.build_file f SET keep_until=NULL FROM waiting JOIN kept USING(account) WHERE f.file_id=waiting.file_id AND f.content_gone_at IS NULL
$$;
DROP TABLE public.green_file,public.data_service_receipt,public.data_service_project,public.data_service_contract,public.financing_check,public.financing_pack,public.financing_setting;
DROP FUNCTION public.financing_check_clear();
DROP INDEX public.power_green_use_document,public.power_green_use_left,public.power_green_use_spent;
REVOKE UPDATE(handled_on,void_at) ON public.power_green_use FROM yhcpower_runtime;
ALTER TABLE public.power_green_use DROP COLUMN use_id,DROP COLUMN day,DROP COLUMN valid_until,DROP COLUMN by_owner,DROP COLUMN created_by,DROP COLUMN handled_on,DROP COLUMN void_at,
 DROP CONSTRAINT power_green_use_kind_check,ADD CONSTRAINT power_green_use_kind_check CHECK(kind IN ('CERT_SOLD','CERT_USED')),
 ADD CONSTRAINT power_green_use_document PRIMARY KEY(kind,document);
DELETE FROM public.schema_migration WHERE version='000198_financing_pack';
COMMIT;
