BEGIN;
-- The numbers and the author stay: undoing them would make desktops refuse updates again.
DROP FUNCTION public.align_with_shipped_data();
DELETE FROM public.schema_migration WHERE version='000168_shipped_revision_floor';
COMMIT;
