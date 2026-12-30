BEGIN;
CREATE TABLE public.weather_resource_current (
 country_code text NOT NULL CHECK(country_code ~ '^[A-Z]{2}$'),
 region_object_id uuid NOT NULL REFERENCES public.catalog_object(object_id),
 source_year integer NOT NULL CHECK(source_year BETWEEN 1900 AND 2200),
 resource_level text NOT NULL CHECK(resource_level IN ('COUNTY','CITY','PROVINCE')),
 resource_version text NOT NULL CHECK(resource_version ~ '^[0-9a-f]{64}$'),
 artifact_sha256 text NOT NULL CHECK(artifact_sha256 ~ '^[0-9a-f]{64}$'),
 metadata jsonb NOT NULL,
 updated_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(country_code,region_object_id,source_year),
 CHECK(metadata->>'countryCode'=country_code),
 CHECK(metadata->>'regionObjectId'=region_object_id::text),
 CHECK((metadata->>'year')::integer=source_year),
 CHECK(metadata->>'level'=resource_level),
 CHECK(metadata->>'resourceVersion'=resource_version),
 CHECK(metadata->>'artifactSha256'=artifact_sha256)
);
CREATE TABLE public.weather_resource_revision (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0)
);
INSERT INTO public.weather_resource_revision(singleton,revision) VALUES(true,0);
ALTER TABLE public.weather_resource_current OWNER TO yhcpower_app;
ALTER TABLE public.weather_resource_revision OWNER TO yhcpower_app;
REVOKE ALL ON public.weather_resource_current, public.weather_resource_revision FROM PUBLIC;
GRANT SELECT ON public.weather_resource_current, public.weather_resource_revision TO yhcpower_runtime;
CREATE FUNCTION public.validate_weather_resource_country() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.catalog_object WHERE object_id=NEW.region_object_id
     AND category_code='ADMIN_REGION' AND scope_type='GLOBAL' AND owner_oem_id IS NULL)
    OR public.catalog_country_code_for_region(NEW.region_object_id) IS DISTINCT FROM NEW.country_code THEN
   RAISE EXCEPTION 'WEATHER_REGION_COUNTRY_INVALID';
 END IF;
 RETURN NEW;
END;
$$;
ALTER FUNCTION public.validate_weather_resource_country() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.validate_weather_resource_country() FROM PUBLIC,yhcpower_runtime;
CREATE TRIGGER weather_resource_country_validate BEFORE INSERT OR UPDATE ON public.weather_resource_current
 FOR EACH ROW EXECUTE FUNCTION public.validate_weather_resource_country();
INSERT INTO public.schema_migration(version) VALUES('000047_weather_resource_current');
COMMIT;
