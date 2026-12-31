BEGIN;
-- 结算中心, second part: the yearly minimum, stopping the data of a customer who does not pay, and what goes on the invoice.

-- The minimum of a contract year, from the second year on, as a share of the licence fee (2000 = 20%). 0: there is none.
-- A bill this many days after its due day may lead to a stop, which the owner decides.
ALTER TABLE public.fee_rule
 ADD COLUMN minimum_bps integer NOT NULL DEFAULT 0 CHECK(minimum_bps BETWEEN 0 AND 10000),
 ADD COLUMN stop_days integer NOT NULL DEFAULT 30 CHECK(stop_days BETWEEN 1 AND 365),
 -- A month is billed once every site reported after its end, or this many days after its end at the latest.
 ADD COLUMN wait_days integer NOT NULL DEFAULT 10 CHECK(wait_days BETWEEN 1 AND 60);

-- What a year stayed below the minimum is one line of its own: no income, only the amount to make up.
-- An order of that year that arrives later takes its fee off again, in a line that names the order.
ALTER TABLE public.fee_entry DROP CONSTRAINT fee_entry_check;
ALTER TABLE public.fee_entry ADD CONSTRAINT fee_entry_check CHECK(
 (source<>'MINIMUM' AND refund_ref='' AND amount_fen>0 AND fee_fen>=0) OR (source<>'MINIMUM' AND refund_ref<>'' AND amount_fen<0 AND fee_fen<=0)
 OR (source='MINIMUM' AND amount_fen=0 AND rate_bps=0 AND ((refund_ref='' AND fee_fen>0) OR (refund_ref<>'' AND fee_fen<0))));
ALTER TABLE public.fee_bill ADD COLUMN minimum_fen bigint NOT NULL DEFAULT 0 CHECK(minimum_fen>=0);

-- `stopped_at`: the owner switched the data of all sites of this contract off because a bill stayed unpaid.
-- `invoice`: what the customer wants on its invoices, typed in at its own site.
ALTER TABLE public.fee_contract
 ADD COLUMN stopped_at timestamptz, ADD COLUMN stopped_by text NOT NULL DEFAULT '' CHECK(length(stopped_by)<=80),
 ADD COLUMN invoice jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(invoice)='object' AND pg_column_size(invoice)<=4000);
GRANT UPDATE(stopped_at,stopped_by,invoice) ON public.fee_contract TO yhcpower_runtime;
-- The sites whose data this stop switched off. One that the owner had switched off before stays off when the contract is reopened.
ALTER TABLE public.fee_contract_site ADD COLUMN stopped boolean NOT NULL DEFAULT false;
GRANT UPDATE(stopped) ON public.fee_contract_site TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000188_settlement_minimum');
COMMIT;
