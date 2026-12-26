BEGIN;

ALTER TABLE public.payment_settings
    ADD COLUMN monthly_price_fen integer CHECK (monthly_price_fen > 0),
    ADD COLUMN monthly_bonus_points integer CHECK (monthly_bonus_points >= 0);

ALTER TABLE public.product_payment_order
    ADD COLUMN channel text NOT NULL DEFAULT 'WECHAT' CHECK (channel IN ('WECHAT', 'ALIPAY')),
    DROP CONSTRAINT product_payment_order_monthly_no_bonus,
    DROP CONSTRAINT product_payment_order_transaction_id_key,
    ADD CONSTRAINT product_payment_order_channel_transaction_key UNIQUE (channel, transaction_id);

INSERT INTO public.schema_migration(version) VALUES ('000122_dual_payment_channels');
COMMIT;
