BEGIN;
DROP FUNCTION public.catalog_settle_residential_price(uuid,uuid[],uuid[]);
DROP FUNCTION public.catalog_discard_residential_draft(uuid);
DELETE FROM public.schema_migration WHERE version='000166_residential_price_book';
COMMIT;
