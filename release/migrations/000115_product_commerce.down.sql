BEGIN;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.product_payment_order)
       OR EXISTS (SELECT 1 FROM public.product_wallet_hold) THEN
        RAISE EXCEPTION 'COMMERCE_ROLLBACK_HAS_DATA';
    END IF;
END
$$;
DROP TABLE public.product_wallet_hold, public.product_wallet_ledger, public.product_wallet,
    public.product_oem_entitlement, public.product_payment_order;
DELETE FROM public.schema_migration WHERE version = '000115_product_commerce';
COMMIT;
