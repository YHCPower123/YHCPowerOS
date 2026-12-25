BEGIN;

CREATE TABLE public.product_verified_refund (
    order_id uuid NOT NULL REFERENCES public.product_payment_order(order_id),
    refund_number text NOT NULL,
    amount_fen integer NOT NULL CHECK (amount_fen > 0),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    recorded_by uuid NOT NULL,
    PRIMARY KEY (order_id, refund_number)
);
ALTER TABLE public.product_verified_refund OWNER TO yhcpower_app;
REVOKE ALL ON public.product_verified_refund FROM PUBLIC;
GRANT SELECT, INSERT ON public.product_verified_refund TO yhcpower_runtime;

CREATE VIEW public.product_net_prepaid_credit AS
    SELECT credit.order_id, credit.user_id, credit.created_at,
           credit.amount_fen - coalesce((SELECT sum(amount_fen) FROM public.product_verified_refund
                                          WHERE order_id=credit.order_id),0) AS amount_fen
    FROM public.product_prepaid_credit credit;
CREATE VIEW public.product_net_promotion_credit AS
    SELECT credit.order_id, credit.referrer_id, credit.available_at,
           greatest(credit.basis_fen - coalesce((SELECT sum(amount_fen) FROM public.product_verified_refund
                                                WHERE order_id=credit.order_id),0),0) * credit.rate_bps / 10000 AS amount_fen
    FROM public.product_promotion_credit credit;
ALTER VIEW public.product_net_prepaid_credit OWNER TO yhcpower_app;
ALTER VIEW public.product_net_promotion_credit OWNER TO yhcpower_app;
REVOKE ALL ON public.product_net_prepaid_credit, public.product_net_promotion_credit FROM PUBLIC;
GRANT SELECT ON public.product_net_prepaid_credit, public.product_net_promotion_credit TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000125_product_refund_reconciliation');
COMMIT;
