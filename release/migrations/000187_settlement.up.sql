BEGIN;
-- 结算中心: what customers with a commercial contract owe. Amounts are whole 分, rates are basis points (500 = 5%).
-- Every entry keeps the rate it was booked with, so a later change of the rules never touches what is booked.

-- The choices offered for new contracts. Each change is a new row. Prices are filled in in the admin, none come with the program.
CREATE TABLE public.fee_rule (
 revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 tiers jsonb NOT NULL CHECK(jsonb_typeof(tiers)='array' AND jsonb_array_length(tiers)<=10),
 due_days integer NOT NULL CHECK(due_days BETWEEN 1 AND 90),
 -- A month below this amount goes over into the next bill.
 carry_fen bigint NOT NULL CHECK(carry_fen BETWEEN 0 AND 10000000),
 changed_at timestamptz NOT NULL DEFAULT now(), changed_by text NOT NULL DEFAULT ''
);
INSERT INTO public.fee_rule(tiers,due_days,carry_fen) VALUES('[]',15,10000);

-- A company we settle with. 项目大厅 will use the same list.
CREATE TABLE public.fee_party (
 party_id uuid PRIMARY KEY,
 name text NOT NULL UNIQUE CHECK(length(btrim(name)) BETWEEN 1 AND 80),
 sample boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX fee_party_one_sample ON public.fee_party(sample) WHERE sample;

-- One contract per company, however many sites and brands it runs.
CREATE TABLE public.fee_contract (
 contract_id uuid PRIMARY KEY,
 party_id uuid NOT NULL UNIQUE REFERENCES public.fee_party(party_id) ON DELETE CASCADE,
 starts_on date NOT NULL, ends_on date, note text NOT NULL DEFAULT '' CHECK(length(note)<=500),
 revision bigint NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(ends_on IS NULL OR ends_on>=starts_on)
);

-- The sites of a contract. The licence code of 数据授权 says which site reports; the sites of the sample have none.
CREATE TABLE public.fee_contract_site (
 site_id uuid PRIMARY KEY,
 contract_id uuid NOT NULL REFERENCES public.fee_contract(contract_id) ON DELETE CASCADE,
 grant_id uuid UNIQUE REFERENCES public.data_grant(grant_id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 80),
 last_report_at timestamptz, added_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fee_contract_site_contract ON public.fee_contract_site(contract_id);

-- Which tier holds from which day on, and the licence fee that is due for it: the whole one first, later the difference.
CREATE TABLE public.fee_term (
 contract_id uuid NOT NULL REFERENCES public.fee_contract(contract_id) ON DELETE CASCADE,
 from_day date NOT NULL,
 tier text NOT NULL CHECK(length(tier) BETWEEN 1 AND 20),
 licence_fen bigint NOT NULL CHECK(licence_fen>=0), rate_bps integer NOT NULL CHECK(rate_bps BETWEEN 0 AND 3000),
 due_fen bigint NOT NULL CHECK(due_fen>=0),
 paid_on date, receipt text NOT NULL DEFAULT '' CHECK(length(receipt)<=80), invoice_no text NOT NULL DEFAULT '' CHECK(length(invoice_no)<=80),
 changed_at timestamptz NOT NULL DEFAULT now(), changed_by text NOT NULL DEFAULT '',
 PRIMARY KEY(contract_id,from_day)
);

-- One line per payment and one negative line per refund. Only ever added; the key makes a second report harmless.
CREATE TABLE public.fee_entry (
 entry_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 contract_id uuid NOT NULL REFERENCES public.fee_contract(contract_id) ON DELETE CASCADE,
 site_id uuid NOT NULL REFERENCES public.fee_contract_site(site_id),
 source text NOT NULL CHECK(source ~ '^[A-Z][A-Z_]{1,30}$'),
 source_ref text NOT NULL CHECK(length(source_ref) BETWEEN 1 AND 80),
 refund_ref text NOT NULL DEFAULT '' CHECK(length(refund_ref)<=80),
 happened_at timestamptz NOT NULL,
 month text NOT NULL CHECK(month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 amount_fen bigint NOT NULL, rate_bps integer NOT NULL, fee_fen bigint NOT NULL,
 booked_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(site_id,source,source_ref,refund_ref),
 CHECK((refund_ref='' AND amount_fen>0 AND fee_fen>=0) OR (refund_ref<>'' AND amount_fen<0 AND fee_fen<=0))
);
CREATE INDEX fee_entry_month ON public.fee_entry(contract_id,month,happened_at DESC);

CREATE TABLE public.fee_bill (
 bill_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 contract_id uuid NOT NULL REFERENCES public.fee_contract(contract_id) ON DELETE CASCADE,
 month text NOT NULL CHECK(month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 orders integer NOT NULL, income_fen bigint NOT NULL, fee_fen bigint NOT NULL, brought_fen bigint NOT NULL, total_fen bigint NOT NULL,
 state text NOT NULL CHECK(state IN ('CARRIED','DUE','PAID')),
 due_on date, paid_on date, receipt text NOT NULL DEFAULT '' CHECK(length(receipt)<=80), invoice_no text NOT NULL DEFAULT '' CHECK(length(invoice_no)<=80),
 made_at timestamptz NOT NULL DEFAULT now(), changed_by text NOT NULL DEFAULT '',
 UNIQUE(contract_id,month), CHECK(total_fen=fee_fen+brought_fen), CHECK((state='PAID')=(paid_on IS NOT NULL)), CHECK((state='CARRIED')=(due_on IS NULL))
);

-- At the customer's site: what the other side answered last, and until when orders were sent.
CREATE TABLE public.fee_report_state (one boolean PRIMARY KEY DEFAULT true CHECK(one), state jsonb NOT NULL DEFAULT '{}');
INSERT INTO public.fee_report_state DEFAULT VALUES;

ALTER TABLE public.fee_rule OWNER TO yhcpower_app;
ALTER TABLE public.fee_party OWNER TO yhcpower_app;
ALTER TABLE public.fee_contract OWNER TO yhcpower_app;
ALTER TABLE public.fee_contract_site OWNER TO yhcpower_app;
ALTER TABLE public.fee_term OWNER TO yhcpower_app;
ALTER TABLE public.fee_entry OWNER TO yhcpower_app;
ALTER TABLE public.fee_bill OWNER TO yhcpower_app;
ALTER TABLE public.fee_report_state OWNER TO yhcpower_app;
REVOKE ALL ON public.fee_rule,public.fee_party,public.fee_contract,public.fee_contract_site,public.fee_term,public.fee_entry,public.fee_bill,public.fee_report_state FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT ON public.fee_rule,public.fee_party,public.fee_contract,public.fee_contract_site,public.fee_term,public.fee_entry,public.fee_bill TO yhcpower_runtime;
GRANT UPDATE(name) ON public.fee_party TO yhcpower_runtime;
GRANT UPDATE(ends_on,note,revision) ON public.fee_contract TO yhcpower_runtime;
GRANT UPDATE(name,last_report_at) ON public.fee_contract_site TO yhcpower_runtime;
GRANT UPDATE(tier,licence_fen,rate_bps,due_fen,paid_on,receipt,invoice_no,changed_at,changed_by) ON public.fee_term TO yhcpower_runtime;
GRANT UPDATE(state,paid_on,receipt,invoice_no,changed_by) ON public.fee_bill TO yhcpower_runtime;
GRANT SELECT,UPDATE ON public.fee_report_state TO yhcpower_runtime;

-- Nothing that was booked can be deleted: only the sample, and a site that never reported.
CREATE FUNCTION public.fee_sample_remove() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 DELETE FROM public.fee_entry WHERE contract_id IN (SELECT contract_id FROM public.fee_contract JOIN public.fee_party USING(party_id) WHERE sample);
 DELETE FROM public.fee_party WHERE sample
$$;
CREATE FUNCTION public.fee_site_remove(site uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH gone AS (DELETE FROM public.fee_contract_site s WHERE s.site_id=site AND NOT EXISTS(SELECT 1 FROM public.fee_entry e WHERE e.site_id=s.site_id)
  AND EXISTS(SELECT 1 FROM public.fee_contract_site o WHERE o.contract_id=s.contract_id AND o.site_id<>s.site_id) RETURNING 1)
 SELECT EXISTS(SELECT 1 FROM gone)
$$;
ALTER FUNCTION public.fee_sample_remove() OWNER TO yhcpower_app;
ALTER FUNCTION public.fee_site_remove(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.fee_sample_remove(),public.fee_site_remove(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fee_sample_remove(),public.fee_site_remove(uuid) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000187_settlement');
COMMIT;
