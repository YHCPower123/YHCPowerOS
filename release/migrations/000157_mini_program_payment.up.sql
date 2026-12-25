BEGIN;

-- Orders paid inside the mini program through WeChat's virtual payment.
ALTER TABLE public.product_payment_order DROP CONSTRAINT product_payment_order_channel_check;
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_channel_check
    CHECK (channel IN ('WECHAT', 'ALIPAY', 'BALANCE', 'WECHAT_VIRTUAL') AND (channel <> 'BALANCE' OR kind <> 'CASH_TOPUP'));

-- WeChat answers a query only together with the payer. provided_at: WeChat knows that the purchase was delivered.
ALTER TABLE public.product_payment_order
    ADD COLUMN payer_open_id text,
    ADD COLUMN provided_at timestamptz,
    ADD CONSTRAINT product_payment_order_payer_check
        CHECK (channel = 'WECHAT_VIRTUAL' OR (payer_open_id IS NULL AND provided_at IS NULL));
CREATE INDEX product_payment_mini_open ON public.product_payment_order(created_at)
    WHERE payer_open_id IS NOT NULL AND provided_at IS NULL;
GRANT UPDATE (payer_open_id, provided_at) ON public.product_payment_order TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000157_mini_program_payment');
COMMIT;
