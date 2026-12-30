BEGIN;
REVOKE EXECUTE ON FUNCTION public.bump_catalog_ui_generation(text[]) FROM yhcpower_runtime;
REVOKE SELECT ON TABLE public.catalog_ui_generation FROM yhcpower_runtime;
DROP FUNCTION public.bump_catalog_ui_generation(text[]);
DROP TABLE public.catalog_ui_generation;
DELETE FROM public.schema_migration WHERE version='000010_catalog_ui_generation';
COMMIT;
