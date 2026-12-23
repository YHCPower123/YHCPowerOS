BEGIN;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.product_catalog_state) OR EXISTS(SELECT 1 FROM public.product_catalog_change)
    OR EXISTS(SELECT 1 FROM public.product_scene_reference) OR EXISTS(SELECT 1 FROM public.product_scene_state) THEN
    RAISE EXCEPTION 'PRODUCT_ROLLBACK_HAS_DATA';
  END IF;
END $$;
DROP FUNCTION public.product_catalog_delete(text,text);
DROP FUNCTION public.product_scene_remove_reference(jsonb,text,bigint);
DROP FUNCTION public.product_catalog_delete_preview(text);
DROP FUNCTION public.product_catalog_import(jsonb,jsonb);
DROP FUNCTION public.product_catalog_admin_read(jsonb);
DROP FUNCTION public.product_catalog_head();
DROP FUNCTION public.product_scene_write(text,text,bigint,jsonb);
DROP FUNCTION public.product_scene_read(text,text);
DROP FUNCTION public.product_catalog_source(text);
DROP TABLE public.product_scene_change,public.product_scene_clock,public.product_scene_state,public.product_scene_reference,public.product_catalog_source_evidence;
DROP FUNCTION public.product_catalog_write(text,text,bigint,jsonb);
DROP FUNCTION public.product_catalog_read(text,text,jsonb);
DROP FUNCTION public.product_catalog_valid_record(jsonb);
DROP TABLE public.product_catalog_change,public.product_catalog_clock,public.product_catalog_state;
DELETE FROM public.schema_migration WHERE version='000058_product_catalog';
COMMIT;
