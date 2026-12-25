BEGIN ISOLATION LEVEL READ COMMITTED;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000098_proposal_catalog_v2' THEN
        RAISE EXCEPTION 'PLATFORM_CONTACT_REQUIRES_000098';
    END IF;
END $$;

CREATE TABLE public.platform_contact_settings (
    singleton boolean PRIMARY KEY DEFAULT TRUE CHECK (singleton=TRUE),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
    phone text NOT NULL DEFAULT '' CHECK (char_length(phone) <= 80),
    group_qr_code text CHECK (char_length(group_qr_code) <= 699075
        AND group_qr_code ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$'),
    customer_service_qr_code text CHECK (char_length(customer_service_qr_code) <= 699075
        AND customer_service_qr_code ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$'),
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.platform_contact_settings(singleton) VALUES (TRUE);
REVOKE ALL ON public.platform_contact_settings FROM PUBLIC, yhcpower_runtime;
GRANT SELECT ON public.platform_contact_settings TO yhcpower_runtime;
GRANT UPDATE (revision, phone, group_qr_code, customer_service_qr_code, updated_by, updated_at)
    ON public.platform_contact_settings TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000099_platform_contact_settings');
COMMIT;
