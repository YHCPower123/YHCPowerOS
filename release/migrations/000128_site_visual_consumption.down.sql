BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.site_visual_consumption_request) THEN
        RAISE EXCEPTION 'Site visual requests exist. Preserve request identity and delivery history.';
    END IF;
END
$$;

DROP TABLE public.site_visual_consumption_request;
DELETE FROM public.schema_migration WHERE version = '000128_site_visual_consumption';

COMMIT;
