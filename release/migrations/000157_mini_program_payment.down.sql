BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.product_payment_order WHERE channel = 'WECHAT_VIRTUAL') THEN
        RAISE EXCEPTION 'MINI_PAYMENT_ROLLBACK_HAS_DATA';
    END IF;
END $$;

DROP INDEX public.product_payment_mini_open;
ALTER TABLE public.product_payment_order
    DROP CONSTRAINT product_payment_order_payer_check,
    DROP COLUMN payer_open_id,
    DROP COLUMN provided_at,
    DROP CONSTRAINT product_payment_order_channel_check;
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_channel_check
    CHECK (channel IN ('WECHAT', 'ALIPAY', 'BALANCE') AND (channel <> 'BALANCE' OR kind <> 'CASH_TOPUP'));
DELETE FROM public.schema_migration WHERE version = '000157_mini_program_payment';
COMMIT;
