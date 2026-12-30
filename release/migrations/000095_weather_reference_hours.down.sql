BEGIN;
DROP TABLE public.weather_reference_hours_draft;
DELETE FROM public.schema_migration WHERE version='000095_weather_reference_hours';
COMMIT;
