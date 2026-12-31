BEGIN;
-- 电费结算和分配 of a project: what the electricity user owes its owner, what was received, and who gets which part.
-- Records only. The money goes straight to the owner's own account; no payment, order or fee of the platform knows these tables.
-- Agreements, receipts, shares and payouts are only ever added. A correction is a new line that takes the first one back.
CREATE TABLE public.sale_agreement (
 agreement_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 -- The last one written for a day holds from that day on.
 from_day date NOT NULL,
 -- Who owned the project then. After a change of owner the account below must be confirmed once before a bill goes out.
 owner_user_id uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 user_name text NOT NULL CHECK(length(btrim(user_name)) BETWEEN 1 AND 80),
 user_contact text NOT NULL DEFAULT '' CHECK(length(user_contact)<=80),
 -- DISCOUNT: the grid price of each period less a discount. FIXED: one price. SAVING: a part of what the user saves.
 mode text NOT NULL CHECK(mode IN ('DISCOUNT','FIXED','SAVING')),
 -- Basis points per period, or for ALL; a price in yuan per kWh; which published price the user pays the grid.
 discounts jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(discounts)='object'),
 fixed_price numeric(12,8) CHECK(fixed_price>0),
 saving_bps integer CHECK(saving_bps BETWEEN 1 AND 10000),
 price_key jsonb CHECK(jsonb_typeof(price_key)='object'),
 surplus_price numeric(12,8) CHECK(surplus_price>=0),
 bill_day integer NOT NULL CHECK(bill_day BETWEEN 1 AND 28),
 pay_days integer NOT NULL CHECK(pay_days BETWEEN 0 AND 180),
 account jsonb NOT NULL CHECK(jsonb_typeof(account)='object'),
 created_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((mode='DISCOUNT')=(discounts<>'{}'::jsonb) AND (mode='FIXED')=(fixed_price IS NOT NULL) AND (mode='SAVING')=(saving_bps IS NOT NULL))
);
CREATE INDEX sale_agreement_project ON public.sale_agreement(project_id,from_day,agreement_id);
-- `body` is the whole bill as it was worked out: the agreement, every kWh and price with where it came from. It is fixed when the bill goes out.
CREATE TABLE public.sale_bill (
 bill_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 month date NOT NULL CHECK(extract(day FROM month)=1),
 state text NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','ISSUED','CONFIRMED','DISPUTED','VOID')),
 body jsonb NOT NULL CHECK(jsonb_typeof(body)='object'),
 total_fen bigint CHECK(total_fen>=0),
 issued_on date, due_on date,
 invoiced_on date, invoice_note text NOT NULL DEFAULT '' CHECK(length(invoice_note)<=200),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(state IN ('DRAFT','VOID') OR total_fen IS NOT NULL AND issued_on IS NOT NULL AND due_on IS NOT NULL)
);
CREATE UNIQUE INDEX sale_bill_month ON public.sale_bill(project_id,month) WHERE state<>'VOID';
CREATE INDEX sale_bill_project ON public.sale_bill(project_id,month);
CREATE FUNCTION public.sale_bill_fixed() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF OLD.state='VOID' OR NEW.project_id<>OLD.project_id OR NEW.month<>OLD.month OR NEW.state='DRAFT' AND OLD.state<>'DRAFT'
  OR OLD.state<>'DRAFT' AND (NEW.body,NEW.total_fen,NEW.issued_on,NEW.due_on) IS DISTINCT FROM (OLD.body,OLD.total_fen,OLD.issued_on,OLD.due_on) THEN
  RAISE EXCEPTION 'SALE_BILL_IS_FIXED';
 END IF;
 RETURN NEW;
END $$;
ALTER FUNCTION public.sale_bill_fixed() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.sale_bill_fixed() FROM PUBLIC;
CREATE TRIGGER sale_bill_fixed BEFORE UPDATE ON public.sale_bill FOR EACH ROW EXECUTE FUNCTION public.sale_bill_fixed();
CREATE TABLE public.sale_bill_event (
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 bill_id uuid NOT NULL REFERENCES public.sale_bill(bill_id) ON DELETE CASCADE,
 state text NOT NULL CHECK(state IN ('DRAFT','ISSUED','CONFIRMED','DISPUTED','VOID')),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=300),
 created_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sale_bill_event_bill ON public.sale_bill_event(bill_id,event_id);
CREATE TABLE public.sale_receipt (
 receipt_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 bill_id uuid NOT NULL REFERENCES public.sale_bill(bill_id) ON DELETE CASCADE,
 amount_fen bigint NOT NULL CHECK(amount_fen<>0),
 day date NOT NULL,
 note text NOT NULL DEFAULT '' CHECK(length(note)<=200),
 -- The line that this one takes back.
 reverses uuid UNIQUE REFERENCES public.sale_receipt(receipt_id) ON DELETE CASCADE,
 created_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((amount_fen<0)=(reverses IS NOT NULL))
);
CREATE INDEX sale_receipt_bill ON public.sale_receipt(bill_id);
-- 出资方. One may be linked to an account with a code that it enters itself; only the fingerprint of the code is kept.
CREATE TABLE public.sale_party (
 party_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 60),
 user_id uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 code_sha256 text UNIQUE CHECK(code_sha256 ~ '^[0-9a-f]{64}$'),
 code_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(project_id,user_id),
 CHECK((code_sha256 IS NULL)=(code_until IS NULL))
);
CREATE INDEX sale_party_user ON public.sale_party(user_id) WHERE user_id IS NOT NULL;
-- Who gets which part from a day on: [{party,bps}], and what is taken off every month before: [{name,fen|bps}].
CREATE TABLE public.sale_share (
 share_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 from_day date NOT NULL,
 parties jsonb NOT NULL CHECK(jsonb_typeof(parties)='array'),
 deductions jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(deductions)='array'),
 created_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sale_share_project ON public.sale_share(project_id,from_day,share_id);
-- What one receipt brought to whom, or which deduction it covered. The lines of a receipt add up to it exactly.
CREATE TABLE public.sale_due (
 receipt_id uuid NOT NULL REFERENCES public.sale_receipt(receipt_id) ON DELETE CASCADE,
 line integer NOT NULL CHECK(line>=0),
 share_id bigint NOT NULL REFERENCES public.sale_share(share_id) ON DELETE CASCADE,
 party_id uuid REFERENCES public.sale_party(party_id) ON DELETE CASCADE,
 deduction text CHECK(length(btrim(deduction)) BETWEEN 1 AND 30),
 amount_fen bigint NOT NULL,
 PRIMARY KEY(receipt_id,line),
 CHECK((party_id IS NULL)<>(deduction IS NULL))
);
CREATE INDEX sale_due_party ON public.sale_due(party_id) WHERE party_id IS NOT NULL;
CREATE TABLE public.sale_payout (
 payout_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 party_id uuid NOT NULL REFERENCES public.sale_party(party_id) ON DELETE CASCADE,
 amount_fen bigint NOT NULL CHECK(amount_fen<>0),
 day date NOT NULL,
 note text NOT NULL DEFAULT '' CHECK(length(note)<=200),
 reverses uuid UNIQUE REFERENCES public.sale_payout(payout_id) ON DELETE CASCADE,
 created_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((amount_fen<0)=(reverses IS NOT NULL))
);
CREATE INDEX sale_payout_party ON public.sale_payout(party_id);
DO $$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['sale_agreement','sale_bill','sale_bill_event','sale_receipt','sale_party','sale_share','sale_due','sale_payout'] LOOP
  EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',name);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,yhcpower_runtime',name);
  EXECUTE format('GRANT SELECT,INSERT ON public.%I TO yhcpower_runtime',name);
 END LOOP;
END $$;
GRANT UPDATE(state,body,total_fen,issued_on,due_on,invoiced_on,invoice_note) ON public.sale_bill TO yhcpower_runtime;
GRANT UPDATE(name,user_id,code_sha256,code_until) ON public.sale_party TO yhcpower_runtime;
-- An unpaid bill is watched like the end of a warranty: it is taken from the bill and stored nowhere else.
CREATE OR REPLACE VIEW public.project_due_item AS
 SELECT due_id AS item_id,false AS device,project_id,kind,title,due_on,days_before,handled_on,created_by FROM public.project_due_date
 UNION ALL
 SELECT device_id,true,project_id,'WARRANTY',name,warranty_until,30,warranty_handled_on,created_by FROM public.project_device WHERE warranty_until IS NOT NULL
 UNION ALL
 SELECT b.bill_id,false,b.project_id,'BILL',to_char(b.month,'YYYY"年"FMMM"月"')||'电费未收齐',b.due_on,0,NULL::date,NULL::uuid FROM public.sale_bill b
  WHERE b.state IN ('ISSUED','CONFIRMED','DISPUTED') AND b.total_fen>coalesce((SELECT sum(r.amount_fen) FROM public.sale_receipt r WHERE r.bill_id=b.bill_id),0);
-- As in 000193, and it knows the word for a bill.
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
  CASE WHEN t.n>1 THEN t.n||' 项' ELSE CASE t.kind WHEN 'FILING' THEN '备案' WHEN 'PERMIT' THEN '许可证' WHEN 'INSURANCE' THEN '保险' WHEN 'WARRANTY' THEN '质保' WHEN 'GREEN' THEN '绿证' WHEN 'CONTRACT' THEN '合同' WHEN 'BILL' THEN '电费' ELSE '事项' END END
   ||CASE WHEN t.moment='SOON' THEN '即将到期' ELSE '已到期' END,
  to_char(t.first_day,'FMMM"月"FMDD"日"')||'，'||t.what||CASE WHEN t.n>1 THEN '等 '||t.n||' 项' ELSE '' END
 FROM told t ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS total=ROW_COUNT;
 RETURN total;
END $$;
INSERT INTO public.schema_migration(version) VALUES('000194_power_sale');
COMMIT;
