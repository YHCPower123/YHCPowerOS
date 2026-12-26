BEGIN;
DROP TRIGGER weather_resource_keep_superseded ON public.weather_resource_current;
DROP FUNCTION public.keep_superseded_weather();
DROP TABLE public.weather_resource_superseded;
DELETE FROM public.schema_migration WHERE version='000169_weather_superseded';
COMMIT;
