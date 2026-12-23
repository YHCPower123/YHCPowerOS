BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.payment_settings WHERE revision > 1) THEN
        RAISE EXCEPTION 'PAYMENT_SETTINGS_ROLLBACK_HAS_DATA';
    END IF;
END
$$;

DROP TABLE public.payment_settings;
DELETE FROM public.schema_migration WHERE version = '000114_payment_settings';
COMMIT;
