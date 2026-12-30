BEGIN;

LOCK TABLE public.product_project_input_export_free_receipt IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.product_project_input_export_free_receipt) THEN
        RAISE EXCEPTION 'Free project input export receipts exist. Preserve their replay history.';
    END IF;
END
$$;

DROP TABLE public.product_project_input_export_free_receipt;
DELETE FROM public.schema_migration WHERE version = '000133_project_input_export_free_receipt';

COMMIT;
