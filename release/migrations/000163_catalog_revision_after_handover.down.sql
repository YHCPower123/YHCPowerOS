BEGIN;
-- The number stays: a lower one would make desktops refuse later prices again.
DELETE FROM public.schema_migration WHERE version='000163_catalog_revision_after_handover';
COMMIT;
