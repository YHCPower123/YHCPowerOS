BEGIN;
-- Desktops refuse data numbered below what their installer brought along (19074), and a database filled
-- from the handover starts counting at 1. The count goes on well above anything released before.
UPDATE public.catalog_formal_data_revision SET revision=100000,source_updated_at=statement_timestamp()
WHERE revision<100000;
INSERT INTO public.schema_migration(version) VALUES('000163_catalog_revision_after_handover');
COMMIT;
