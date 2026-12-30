BEGIN;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.proxy_tariff_rule) THEN RAISE EXCEPTION 'Retain published rule history; rollback requires an empty table'; END IF; END $$;
DROP TRIGGER proxy_tariff_rule_publish_guard ON public.catalog_release;
DROP FUNCTION public.proxy_tariff_rule_publish_guard();
DROP TABLE public.proxy_tariff_rule;
DROP FUNCTION public.proxy_tariff_rule_payload_guard();
DELETE FROM public.schema_migration WHERE version='000093_proxy_tariff_rules';
COMMIT;
