BEGIN ISOLATION LEVEL READ COMMITTED;
LOCK TABLE public.platform_contact_settings IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000099_platform_contact_settings'
       OR EXISTS (SELECT FROM public.platform_contact_settings
                  WHERE revision <> 1 OR phone <> '' OR group_qr_code IS NOT NULL
                     OR customer_service_qr_code IS NOT NULL OR updated_by IS NOT NULL) THEN
        RAISE EXCEPTION 'PLATFORM_CONTACT_ROLLBACK_WOULD_DISCARD_DATA';
    END IF;
END $$;

DROP TABLE public.platform_contact_settings;
DELETE FROM public.schema_migration WHERE version='000099_platform_contact_settings';
COMMIT;
