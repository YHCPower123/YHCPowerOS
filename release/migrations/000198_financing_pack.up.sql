BEGIN;
-- 融资资料, 绿证登记 and 数据服务合同. No money, no share, no certificate of our own is made, sold or held here.

-- 融资资料: the pack itself is made and kept on the user's side. Here is only what it was: the fingerprint of its content,
-- which the server worked out from its own records at that moment, and the fingerprint of the code to ask with.
CREATE TABLE public.financing_pack (
 pack_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 first_month date NOT NULL CHECK(extract(day FROM first_month)=1),
 last_month date NOT NULL CHECK(extract(day FROM last_month)=1),
 sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 sources jsonb NOT NULL CHECK(jsonb_typeof(sources)='object'),
 code_sha256 text NOT NULL UNIQUE CHECK(code_sha256 ~ '^[0-9a-f]{64}$'), code_end text NOT NULL CHECK(length(code_end)=4),
 created_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
 CHECK(last_month>=first_month AND last_month<first_month+interval '36 months')
);
CREATE INDEX financing_pack_project ON public.financing_pack(project_id,created_at DESC);
-- Every question for a code. Without a pack: a code that nobody knows; those go after 90 days.
CREATE TABLE public.financing_check (
 check_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 pack_id uuid REFERENCES public.financing_pack(pack_id) ON DELETE CASCADE,
 result text NOT NULL CHECK(result IN ('SAME','DIFFERENT','GONE')),
 checked_at timestamptz NOT NULL DEFAULT now(),
 CHECK(pack_id IS NOT NULL OR result='GONE')
);
CREATE INDEX financing_check_pack ON public.financing_check(pack_id,checked_at);
CREATE INDEX financing_check_unknown ON public.financing_check(checked_at) WHERE pack_id IS NULL;
CREATE TABLE public.financing_setting (
 one boolean PRIMARY KEY DEFAULT true CHECK(one),
 -- Whether a code can be asked for without signing in.
 open boolean NOT NULL DEFAULT true,
 changed_by text NOT NULL DEFAULT '' CHECK(length(changed_by)<=120), updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.financing_setting DEFAULT VALUES;
CREATE FUNCTION public.financing_check_clear() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 DELETE FROM public.financing_check WHERE pack_id IS NULL AND checked_at<now()-interval '90 days'
$$;

-- 数据服务合同: a fee for work with data on some projects. The tables of 000187 stay as they are: there a company has one contract,
-- bound to its sites, with a tier and a bill per month from reported orders; here is one amount per contract.
CREATE TABLE public.data_service_contract (
 contract_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 party_id uuid REFERENCES public.fee_party(party_id), company text CHECK(length(btrim(company)) BETWEEN 1 AND 80),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 120),
 basis text NOT NULL CHECK(basis IN ('CONTRACT','FINANCING')),
 base_fen bigint NOT NULL CHECK(base_fen BETWEEN 1 AND 100000000000000),
 rate_bps integer NOT NULL CHECK(rate_bps BETWEEN 1 AND 10000),
 due_fen bigint NOT NULL, CHECK(due_fen=(base_fen*rate_bps+5000)/10000),
 state text NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','SIGNED','ENDED')),
 signed_on date, note text NOT NULL DEFAULT '' CHECK(length(note)<=500),
 revision integer NOT NULL DEFAULT 1, changed_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((party_id IS NULL)<>(company IS NULL)), CHECK(state<>'SIGNED' OR signed_on IS NOT NULL)
);
CREATE TABLE public.data_service_project (
 contract_id uuid NOT NULL REFERENCES public.data_service_contract(contract_id) ON DELETE CASCADE,
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id),
 PRIMARY KEY(contract_id,project_id)
);
CREATE INDEX data_service_project_project ON public.data_service_project(project_id);
-- Bank transfers, written down by hand. Only ever added; a mistake is taken back by a line of the opposite amount.
CREATE TABLE public.data_service_receipt (
 line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 contract_id uuid NOT NULL REFERENCES public.data_service_contract(contract_id),
 amount_fen bigint NOT NULL CHECK(amount_fen<>0), day date NOT NULL,
 bank_ref text NOT NULL DEFAULT '' CHECK(length(bank_ref)<=80), note text NOT NULL DEFAULT '' CHECK(length(note)<=200),
 reverses uuid UNIQUE REFERENCES public.data_service_receipt(line_id),
 changed_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((reverses IS NULL)=(amount_fen>0))
);
CREATE INDEX data_service_receipt_contract ON public.data_service_receipt(contract_id,created_at);

-- 绿证: the owner of a project registers here too. CERT_SOLD and CERT_USED (bought and used) count in the carbon month as before.
-- CERT_ISSUED: issued for the project. CERT_KEPT: issued for the project and used by its own consumer. Neither changes a
-- carbon month: the electricity used on site has no emissions there already, and what went to the grid is not counted twice.
ALTER TABLE public.power_green_use DROP CONSTRAINT power_green_use_document, DROP CONSTRAINT power_green_use_kind_check,
 ADD CONSTRAINT power_green_use_kind_check CHECK(kind IN ('CERT_ISSUED','CERT_SOLD','CERT_USED','CERT_KEPT')),
 ADD COLUMN use_id uuid NOT NULL DEFAULT gen_random_uuid(), ADD PRIMARY KEY(use_id),
 ADD COLUMN day date, ADD COLUMN valid_until date CHECK(valid_until IS NULL OR kind='CERT_ISSUED'),
 -- Registered on the page of the project; otherwise in the admin.
 ADD COLUMN by_owner boolean NOT NULL DEFAULT false,
 ADD COLUMN created_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 ADD COLUMN handled_on date, ADD COLUMN void_at timestamptz;
-- One number once on the whole platform: for being issued, for leaving its project, and for being used up.
CREATE UNIQUE INDEX power_green_use_document ON public.power_green_use(kind,document) WHERE void_at IS NULL;
CREATE UNIQUE INDEX power_green_use_left ON public.power_green_use(document) WHERE void_at IS NULL AND kind IN ('CERT_SOLD','CERT_KEPT');
CREATE UNIQUE INDEX power_green_use_spent ON public.power_green_use(document) WHERE void_at IS NULL AND kind IN ('CERT_USED','CERT_KEPT');
GRANT UPDATE(handled_on,void_at) ON public.power_green_use TO yhcpower_runtime;
-- The papers, with the rules of 工程记录 for size, room and days (000192). They count in the room of account_id.
CREATE TABLE public.green_file (
 file_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 use_id uuid NOT NULL REFERENCES public.power_green_use(use_id) ON DELETE RESTRICT,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120), mime text NOT NULL CHECK(length(mime) BETWEEN 3 AND 100),
 bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 104857600), sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 place text NOT NULL CHECK(place='DISK' OR place ~ '^[a-z0-9-]{2,40}/[a-z0-9-]{3,63}$'),
 keep_until timestamptz, content_gone_at timestamptz,
 account_id uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX green_file_use ON public.green_file(use_id);
CREATE INDEX green_file_content ON public.green_file(place,sha256) WHERE content_gone_at IS NULL;
CREATE INDEX green_file_due ON public.green_file(keep_until) WHERE content_gone_at IS NULL AND keep_until IS NOT NULL;
CREATE INDEX green_file_account ON public.green_file(account_id) WHERE content_gone_at IS NULL;

CREATE OR REPLACE VIEW public.kept_file AS
 SELECT place,sha256,bytes,content_gone_at FROM public.build_file UNION ALL SELECT place,sha256,bytes,content_gone_at FROM public.hall_file
 UNION ALL SELECT place,sha256,bytes,content_gone_at FROM public.team_article_file UNION ALL SELECT place,sha256,bytes,content_gone_at FROM public.green_file;
CREATE OR REPLACE FUNCTION public.build_space_used(owner_id uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT (SELECT coalesce(sum(f.bytes),0)::bigint FROM public.build_file f JOIN public.build_step s USING(step_id) JOIN public.platform_project p USING(project_id)
  LEFT JOIN public.team t ON t.team_id=p.team_id WHERE f.content_gone_at IS NULL AND coalesce(t.owner_user_id,p.owner_user_id)=owner_id)
 +(SELECT coalesce(sum(bytes),0)::bigint FROM public.hall_file WHERE content_gone_at IS NULL AND account_id=owner_id)
 +(SELECT coalesce(sum(bytes),0)::bigint FROM public.team_article_file WHERE void_at IS NULL AND account_id=owner_id)
 +(SELECT coalesce(sum(bytes),0)::bigint FROM public.green_file WHERE content_gone_at IS NULL AND account_id=owner_id)
$$;
CREATE OR REPLACE FUNCTION public.build_file_keep(payer uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH waiting AS (
  SELECT f.file_id,coalesce(t.owner_user_id,p.owner_user_id) AS account FROM public.build_file f JOIN public.build_step s USING(step_id)
  JOIN public.platform_project p USING(project_id) LEFT JOIN public.team t ON t.team_id=p.team_id
  WHERE f.keep_until IS NOT NULL AND f.content_gone_at IS NULL
  UNION ALL SELECT file_id,account_id FROM public.hall_file WHERE keep_until IS NOT NULL AND content_gone_at IS NULL
  UNION ALL SELECT file_id,account_id FROM public.green_file WHERE keep_until IS NOT NULL AND content_gone_at IS NULL
 ), kept AS (
  SELECT account FROM (SELECT DISTINCT account FROM waiting WHERE payer IS NULL OR account=payer) accounts
  WHERE public.build_space_terms(account)->>'keepDays' IS NULL
 ), hall AS (
  UPDATE public.hall_file f SET keep_until=NULL FROM waiting JOIN kept USING(account) WHERE f.file_id=waiting.file_id AND f.content_gone_at IS NULL
 ), green AS (
  UPDATE public.green_file f SET keep_until=NULL FROM waiting JOIN kept USING(account) WHERE f.file_id=waiting.file_id AND f.content_gone_at IS NULL
 ) UPDATE public.build_file f SET keep_until=NULL FROM waiting JOIN kept USING(account) WHERE f.file_id=waiting.file_id AND f.content_gone_at IS NULL
$$;
-- As in 000194, and the end of a certificate that is still there. `certificate` says that it is dealt with on the page of the certificates.
CREATE OR REPLACE VIEW public.project_due_item AS
 SELECT due_id AS item_id,false AS device,project_id,kind,title,due_on,days_before,handled_on,created_by,false AS certificate FROM public.project_due_date
 UNION ALL
 SELECT device_id,true,project_id,'WARRANTY',name,warranty_until,30,warranty_handled_on,created_by,false FROM public.project_device WHERE warranty_until IS NOT NULL
 UNION ALL
 SELECT b.bill_id,false,b.project_id,'BILL',to_char(b.month,'YYYY"年"FMMM"月"')||'电费未收齐',b.due_on,0,NULL::date,NULL::uuid,false FROM public.sale_bill b
  WHERE b.state IN ('ISSUED','CONFIRMED','DISPUTED') AND b.total_fen>coalesce((SELECT sum(r.amount_fen) FROM public.sale_receipt r WHERE r.bill_id=b.bill_id),0)
 UNION ALL
 SELECT g.use_id,false,g.project_id,'GREEN','绿证 '||g.document,g.valid_until,30,g.handled_on,g.created_by,true FROM public.power_green_use g
  WHERE g.kind='CERT_ISSUED' AND g.valid_until IS NOT NULL AND g.void_at IS NULL
  AND NOT EXISTS(SELECT 1 FROM public.power_green_use o WHERE o.document=g.document AND o.kind IN ('CERT_SOLD','CERT_KEPT') AND o.void_at IS NULL);

DO $$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['financing_pack','financing_check','financing_setting','data_service_contract','data_service_project','data_service_receipt','green_file'] LOOP
  EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',name);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,yhcpower_runtime',name);
  EXECUTE format('GRANT SELECT ON public.%I TO yhcpower_runtime',name);
 END LOOP;
END $$;
GRANT INSERT ON public.financing_pack,public.financing_check,public.data_service_contract,public.data_service_project,public.data_service_receipt,public.green_file TO yhcpower_runtime;
GRANT UPDATE(revoked_at) ON public.financing_pack TO yhcpower_runtime;
GRANT UPDATE(open,changed_by,updated_at) ON public.financing_setting TO yhcpower_runtime;
GRANT UPDATE(party_id,company,title,basis,base_fen,rate_bps,due_fen,state,signed_on,note,revision,changed_by,updated_at) ON public.data_service_contract TO yhcpower_runtime;
GRANT DELETE ON public.data_service_project TO yhcpower_runtime;
GRANT UPDATE(content_gone_at) ON public.green_file TO yhcpower_runtime;
ALTER FUNCTION public.financing_check_clear() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.financing_check_clear() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.financing_check_clear() TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000198_financing_pack');
COMMIT;
