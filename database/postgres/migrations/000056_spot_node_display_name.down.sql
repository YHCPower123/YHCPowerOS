BEGIN;
DROP FUNCTION public.catalog_rename_spot_node(text,uuid,text,uuid,bigint,uuid[],text,uuid);
DROP TRIGGER realtime_price_immutable_trigger ON public.realtime_price_month;
CREATE TRIGGER realtime_price_immutable_trigger BEFORE INSERT OR UPDATE ON public.realtime_price_month
  FOR EACH ROW EXECUTE FUNCTION public.proxy_tariff_v22_immutable_payload();
DROP FUNCTION public.spot_name_immutable_payload();
DELETE FROM public.schema_migration WHERE version='000056_spot_node_display_name';
COMMIT;
