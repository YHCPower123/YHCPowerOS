BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.product_verified_refund) THEN
        RAISE EXCEPTION 'PRODUCT_REFUND_HAS_RECORDS';
    END IF;
END;
$$;

DROP VIEW public.product_net_prepaid_credit, public.product_net_promotion_credit;
DROP TABLE public.product_verified_refund;
DELETE FROM public.schema_migration WHERE version='000125_product_refund_reconciliation';
COMMIT;
