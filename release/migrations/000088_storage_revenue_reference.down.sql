BEGIN;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.storage_revenue_reference) THEN RAISE EXCEPTION 'STORAGE_ROLLBACK_HAS_BUSINESS_DATA'; END IF; END $$;
DO $compat$ DECLARE definition text; original text; BEGIN
 SELECT pg_get_functiondef('public.catalog_proxy_v22_exact_delete_guard()'::regprocedure) INTO original;
 IF position('storage_revenue_delete_ticketed' IN original)=0 THEN RAISE EXCEPTION 'STORAGE_DELETE_GUARD_DRIFT'; END IF;
 definition:=replace(original,$hook$IF TG_TABLE_NAME <> 'catalog_object' THEN IF public.storage_revenue_delete_ticketed(OLD.release_id) THEN RETURN OLD; END IF; END IF;$hook$,'');
 EXECUTE definition;
END $compat$;
DROP FUNCTION public.storage_revenue_delete_exact(uuid,text,uuid);
DROP FUNCTION public.storage_revenue_delete_preview(uuid);
DROP FUNCTION public.storage_revenue_delete_ticketed(uuid);
DROP TRIGGER storage_revenue_publish_guard ON public.catalog_release;
DROP FUNCTION public.storage_revenue_publish_guard();
DROP TABLE public.storage_revenue_reference;
DROP FUNCTION public.storage_revenue_payload_guard();
DELETE FROM public.schema_migration WHERE version='000088_storage_revenue_reference';
COMMIT;
