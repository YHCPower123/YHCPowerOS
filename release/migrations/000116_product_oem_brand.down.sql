BEGIN;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.product_oem_brand) THEN
        RAISE EXCEPTION 'OEM_BRAND_ROLLBACK_HAS_DATA';
    END IF;
END
$$;
DROP TABLE public.product_oem_brand;
DELETE FROM public.schema_migration WHERE version = '000116_product_oem_brand';
COMMIT;
