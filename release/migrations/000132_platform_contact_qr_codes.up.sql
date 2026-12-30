BEGIN;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000131_registration_source_points' THEN
        RAISE EXCEPTION 'PLATFORM_CONTACT_QR_CODES_REQUIRES_000131';
    END IF;
END $$;

ALTER TABLE public.platform_contact_settings
    ADD COLUMN official_account_qr_code text CHECK (char_length(official_account_qr_code) <= 699075
        AND official_account_qr_code ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$'),
    ADD COLUMN mini_program_qr_code text CHECK (char_length(mini_program_qr_code) <= 699075
        AND mini_program_qr_code ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$');
GRANT UPDATE (official_account_qr_code, mini_program_qr_code) ON public.platform_contact_settings TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000132_platform_contact_qr_codes');
COMMIT;
