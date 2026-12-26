BEGIN;
DELETE FROM public.schema_migration WHERE version='000019_tou_price_area_source';
DROP TABLE public.tou_price_area_source;
COMMIT;
