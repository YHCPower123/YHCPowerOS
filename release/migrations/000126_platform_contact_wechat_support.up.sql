BEGIN;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000125_product_refund_reconciliation' THEN
        RAISE EXCEPTION 'PLATFORM_CONTACT_WECHAT_SUPPORT_REQUIRES_000125';
    END IF;
END $$;

ALTER TABLE public.platform_contact_settings
    ADD COLUMN wechat_customer_service_url text CHECK (
        char_length(wechat_customer_service_url) <= 512
        AND wechat_customer_service_url ~ '^https://work[.]weixin[.]qq[.]com/(kfid|kf)/[A-Za-z0-9_-]+([?](id|enc_scene|encScene|scene_param)=[A-Za-z0-9_.~%+=-]+(&(id|enc_scene|encScene|scene_param)=[A-Za-z0-9_.~%+=-]+)*)?$'
    );
GRANT UPDATE (wechat_customer_service_url) ON public.platform_contact_settings TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000126_platform_contact_wechat_support');
COMMIT;
