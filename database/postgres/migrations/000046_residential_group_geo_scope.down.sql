BEGIN;
-- Removing formal metadata must invalidate current distribution in this transaction.
DELETE FROM public.residential_tariff_geo_scope;
DROP TABLE public.residential_tariff_geo_scope;
DROP FUNCTION public.validate_residential_geo_scope();
DELETE FROM public.schema_migration WHERE version='000046_residential_group_geo_scope';
COMMIT;
