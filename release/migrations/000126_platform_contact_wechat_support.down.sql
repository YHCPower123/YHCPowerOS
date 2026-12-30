BEGIN;
LOCK TABLE public.platform_contact_settings IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000126_platform_contact_wechat_support'
        OR EXISTS (SELECT FROM public.platform_contact_settings WHERE wechat_customer_service_url IS NOT NULL)
    THEN
        RAISE EXCEPTION 'PLATFORM_CONTACT_WECHAT_SUPPORT_ROLLBACK_REFUSED';
    END IF;
END $$;

ALTER TABLE public.platform_contact_settings DROP COLUMN wechat_customer_service_url;
DELETE FROM public.schema_migration WHERE version='000126_platform_contact_wechat_support';
COMMIT;
