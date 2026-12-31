BEGIN;
-- A bill of the technical service fee can be paid by scanning a code. One row per code that was shown;
-- the answer of the payment company marks the bill as paid. Transfers stay as they are.
CREATE TABLE public.fee_bill_payment (
 payment_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 bill_id uuid NOT NULL REFERENCES public.fee_bill(bill_id) ON DELETE CASCADE,
 amount_fen bigint NOT NULL CHECK(amount_fen>0),
 state text NOT NULL DEFAULT 'WAITING' CHECK(state IN ('WAITING','PAID')),
 code_url text, transaction_id text UNIQUE CHECK(length(transaction_id)<=64),
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, paid_at timestamptz,
 CHECK((state='PAID')=(transaction_id IS NOT NULL))
);
CREATE INDEX fee_bill_payment_bill ON public.fee_bill_payment(bill_id,created_at DESC);
ALTER TABLE public.fee_bill_payment OWNER TO yhcpower_app;
REVOKE ALL ON public.fee_bill_payment FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT ON public.fee_bill_payment TO yhcpower_runtime;
GRANT UPDATE(state,code_url,transaction_id,paid_at) ON public.fee_bill_payment TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000189_settlement_scan_pay');
COMMIT;
