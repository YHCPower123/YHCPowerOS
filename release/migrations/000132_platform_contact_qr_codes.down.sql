BEGIN;
LOCK TABLE public.platform_contact_settings IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000132_platform_contact_qr_codes'
        OR EXISTS (SELECT FROM public.platform_contact_settings
                   WHERE official_account_qr_code IS NOT NULL OR mini_program_qr_code IS NOT NULL)
    THEN
        RAISE EXCEPTION 'PLATFORM_CONTACT_QR_CODES_ROLLBACK_REFUSED';
    END IF;
END $$;

ALTER TABLE public.platform_contact_settings DROP COLUMN official_account_qr_code, DROP COLUMN mini_program_qr_code;
DELETE FROM public.schema_migration WHERE version='000132_platform_contact_qr_codes';
COMMIT;
