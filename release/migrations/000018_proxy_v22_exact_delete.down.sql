BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_proxy_v22_delete_audit) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_AUDIT_EXISTS_DOWN_REFUSED';
  END IF;
END;
$$;

DROP TRIGGER proxy_tariff_v22_main_exact_delete_guard_trigger ON public.proxy_tariff_v3;
DROP TRIGGER proxy_tariff_v22_rate_exact_delete_guard_trigger ON public.proxy_tariff_rate_v3;
DROP TRIGGER proxy_tariff_v22_component_exact_delete_guard_trigger ON public.proxy_tariff_component_v3;
DROP TRIGGER proxy_tariff_v22_detail_exact_delete_guard_trigger ON public.proxy_tariff_v22_detail;
DROP TRIGGER proxy_tariff_v22_main_immutable_trigger ON public.proxy_tariff_v3;
DROP TRIGGER proxy_tariff_v22_rate_immutable_trigger ON public.proxy_tariff_rate_v3;
DROP TRIGGER proxy_tariff_v22_component_immutable_trigger ON public.proxy_tariff_component_v3;
DROP TRIGGER proxy_tariff_v22_detail_immutable_trigger ON public.proxy_tariff_v22_detail;
CREATE TRIGGER proxy_tariff_v22_main_immutable_trigger BEFORE INSERT OR UPDATE OR DELETE ON public.proxy_tariff_v3
  FOR EACH ROW EXECUTE FUNCTION public.proxy_tariff_v22_immutable_payload();
CREATE TRIGGER proxy_tariff_v22_rate_immutable_trigger BEFORE INSERT OR UPDATE OR DELETE ON public.proxy_tariff_rate_v3
  FOR EACH ROW EXECUTE FUNCTION public.proxy_tariff_v22_immutable_payload();
CREATE TRIGGER proxy_tariff_v22_component_immutable_trigger BEFORE INSERT OR UPDATE OR DELETE ON public.proxy_tariff_component_v3
  FOR EACH ROW EXECUTE FUNCTION public.proxy_tariff_v22_immutable_payload();
CREATE TRIGGER proxy_tariff_v22_detail_immutable_trigger BEFORE INSERT OR UPDATE OR DELETE ON public.proxy_tariff_v22_detail
  FOR EACH ROW EXECUTE FUNCTION public.proxy_tariff_v22_immutable_payload();

DROP TRIGGER catalog_release_exact_delete_guard_trigger ON public.catalog_release;
DROP TRIGGER catalog_release_guard_trigger ON public.catalog_release;
CREATE TRIGGER catalog_release_guard_trigger BEFORE INSERT OR UPDATE OR DELETE ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_release_guard();
DROP TRIGGER catalog_release_source_exact_delete_guard_trigger ON public.catalog_release_source;
DROP TRIGGER catalog_release_source_guard_trigger ON public.catalog_release_source;
CREATE TRIGGER catalog_release_source_guard_trigger BEFORE INSERT OR UPDATE OR DELETE ON public.catalog_release_source
  FOR EACH ROW EXECUTE FUNCTION public.catalog_release_source_guard();
DROP TRIGGER catalog_object_exact_delete_guard_trigger ON public.catalog_object;
DROP TRIGGER catalog_object_immutable_trigger ON public.catalog_object;
CREATE TRIGGER catalog_object_immutable_trigger BEFORE UPDATE OR DELETE ON public.catalog_object
  FOR EACH ROW EXECUTE FUNCTION public.catalog_object_immutable();

DROP FUNCTION public.catalog_purge_proxy_v22_superseded(uuid,uuid,uuid);
DROP FUNCTION public.catalog_delete_proxy_v22_exact(uuid,text,uuid);
DROP FUNCTION public.catalog_proxy_v22_delete_preview(uuid);
DROP FUNCTION public.catalog_proxy_v22_exact_delete_guard();
DROP FUNCTION public.catalog_proxy_v22_delete_ticketed(uuid);
DROP TRIGGER catalog_proxy_v22_ticket_commit_guard ON public.catalog_proxy_v22_delete_ticket;
DROP FUNCTION public.catalog_proxy_v22_ticket_empty_at_commit();
DROP TABLE public.catalog_proxy_v22_delete_ticket;
DROP TRIGGER catalog_proxy_v22_delete_audit_immutable_trigger ON public.catalog_proxy_v22_delete_audit;
DROP TABLE public.catalog_proxy_v22_delete_audit;

DELETE FROM public.schema_migration WHERE version='000018_proxy_v22_exact_delete';
COMMIT;
