BEGIN;
-- Saved projects name the exact climate version they adopted. Publishing a newer version replaced the row, so the
-- web edition could no longer open those projects' climate data. Every replaced version now stays readable here.
CREATE TABLE public.weather_resource_superseded (
 country_code text NOT NULL,
 region_object_id uuid NOT NULL REFERENCES public.catalog_object(object_id),
 source_year integer NOT NULL,
 resource_version text NOT NULL CHECK(resource_version ~ '^[0-9a-f]{64}$'),
 metadata jsonb NOT NULL,
 superseded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(country_code,region_object_id,source_year,resource_version),
 CHECK(metadata->>'resourceVersion'=resource_version)
);
ALTER TABLE public.weather_resource_superseded OWNER TO yhcpower_app;
REVOKE ALL ON public.weather_resource_superseded FROM PUBLIC,yhcpower_runtime;
GRANT SELECT ON public.weather_resource_superseded TO yhcpower_runtime;
CREATE FUNCTION public.keep_superseded_weather() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
 INSERT INTO public.weather_resource_superseded(country_code,region_object_id,source_year,resource_version,metadata)
  VALUES(OLD.country_code,OLD.region_object_id,OLD.source_year,OLD.resource_version,OLD.metadata) ON CONFLICT DO NOTHING;
 RETURN NULL;
END $$;
ALTER FUNCTION public.keep_superseded_weather() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.keep_superseded_weather() FROM PUBLIC,yhcpower_runtime;
CREATE TRIGGER weather_resource_keep_superseded AFTER UPDATE ON public.weather_resource_current
 FOR EACH ROW WHEN (OLD.resource_version IS DISTINCT FROM NEW.resource_version) EXECUTE FUNCTION public.keep_superseded_weather();
INSERT INTO public.schema_migration(version) VALUES('000169_weather_superseded');
COMMIT;
