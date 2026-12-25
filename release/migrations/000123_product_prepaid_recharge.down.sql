BEGIN;

-- The restored constraint rejects rollback if any prepaid orders already exist.
ALTER TABLE public.product_payment_order DROP CONSTRAINT product_payment_order_cash_topup_check;
ALTER TABLE public.product_payment_order DROP CONSTRAINT product_payment_order_kind_check;
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_kind_check
    CHECK (kind IN ('POINTS', 'PERSONAL', 'TEAM', 'PERSONAL_MONTHLY'));
ALTER TABLE public.product_payment_order DROP CONSTRAINT product_payment_order_channel_check;
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_channel_check
    CHECK (channel IN ('WECHAT', 'ALIPAY'));
DROP TABLE public.product_prepaid_spend;
DROP TABLE public.product_prepaid_credit;

DELETE FROM public.schema_migration WHERE version = '000123_product_prepaid_recharge';
COMMIT;
