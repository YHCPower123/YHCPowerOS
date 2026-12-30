BEGIN;

ALTER TABLE public.product_payment_order DROP CONSTRAINT product_payment_order_kind_check;
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_kind_check
    CHECK (kind IN ('POINTS', 'PERSONAL', 'TEAM', 'PERSONAL_MONTHLY', 'CASH_TOPUP'));
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_cash_topup_check
    CHECK (kind <> 'CASH_TOPUP' OR (amount_fen BETWEEN 100 AND 300000 AND oem_bonus_points = 0));

ALTER TABLE public.product_payment_order DROP CONSTRAINT product_payment_order_channel_check;
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_channel_check
    CHECK (channel IN ('WECHAT', 'ALIPAY', 'BALANCE') AND (channel <> 'BALANCE' OR kind <> 'CASH_TOPUP'));

CREATE TABLE public.product_prepaid_credit (
    order_id uuid PRIMARY KEY REFERENCES public.product_payment_order(order_id),
    user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
    amount_fen integer NOT NULL CHECK (amount_fen BETWEEN 100 AND 300000),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX product_prepaid_credit_by_user ON public.product_prepaid_credit(user_id, created_at, order_id);
ALTER TABLE public.product_prepaid_credit OWNER TO yhcpower_app;
REVOKE ALL ON public.product_prepaid_credit FROM PUBLIC;
GRANT SELECT, INSERT ON public.product_prepaid_credit TO yhcpower_runtime;

CREATE TABLE public.product_prepaid_spend (
    purchase_id uuid NOT NULL REFERENCES public.product_payment_order(order_id),
    credit_id uuid NOT NULL REFERENCES public.product_prepaid_credit(order_id),
    amount_fen integer NOT NULL CHECK (amount_fen > 0),
    PRIMARY KEY (purchase_id, credit_id)
);
CREATE INDEX product_prepaid_spend_by_credit ON public.product_prepaid_spend(credit_id);
ALTER TABLE public.product_prepaid_spend OWNER TO yhcpower_app;
REVOKE ALL ON public.product_prepaid_spend FROM PUBLIC;
GRANT SELECT, INSERT ON public.product_prepaid_spend TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000123_product_prepaid_recharge');
COMMIT;
