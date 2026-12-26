BEGIN;
DROP TABLE public.weather_resource_current;
DROP FUNCTION public.validate_weather_resource_country();
DROP TABLE public.weather_resource_revision;
DELETE FROM public.schema_migration WHERE version='000047_weather_resource_current';
COMMIT;
