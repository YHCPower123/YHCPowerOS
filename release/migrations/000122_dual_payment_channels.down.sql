BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.product_payment_order
               WHERE channel <> 'WECHAT' OR (kind = 'PERSONAL_MONTHLY' AND oem_bonus_points <> 0))
        OR EXISTS (SELECT 1 FROM public.payment_settings
                   WHERE monthly_price_fen IS NOT NULL OR monthly_bonus_points IS NOT NULL)
    THEN
        RAISE EXCEPTION 'DUAL_PAYMENT_ROLLBACK_HAS_DATA';
    END IF;
END $$;

ALTER TABLE public.product_payment_order
    DROP CONSTRAINT product_payment_order_channel_transaction_key,
    DROP COLUMN channel,
    ADD CONSTRAINT product_payment_order_transaction_id_key UNIQUE (transaction_id),
    ADD CONSTRAINT product_payment_order_monthly_no_bonus
        CHECK (kind <> 'PERSONAL_MONTHLY' OR oem_bonus_points = 0);

ALTER TABLE public.payment_settings DROP COLUMN monthly_price_fen, DROP COLUMN monthly_bonus_points;
DELETE FROM public.schema_migration WHERE version = '000122_dual_payment_channels';
COMMIT;
