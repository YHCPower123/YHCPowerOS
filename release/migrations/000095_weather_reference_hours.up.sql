BEGIN;
CREATE TABLE public.weather_reference_hours_draft (
 country_code text NOT NULL CHECK(country_code ~ '^[A-Z]{2}$'),
 province_object_id uuid NOT NULL REFERENCES public.catalog_object(object_id),
 source_year integer NOT NULL CHECK(source_year BETWEEN 1900 AND 2200),
 revision bigint NOT NULL CHECK(revision>0),
 payload jsonb CHECK(payload IS NULL OR jsonb_typeof(payload)='object'),
 updated_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(country_code,province_object_id,source_year)
);
ALTER TABLE public.weather_reference_hours_draft OWNER TO yhcpower_app;
REVOKE ALL ON public.weather_reference_hours_draft FROM PUBLIC,yhcpower_runtime;
-- Same scoped runtime storage channel as weather_resource_current; HTTP writes require administrator MAINTAIN.
GRANT SELECT,INSERT,UPDATE ON public.weather_reference_hours_draft TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000095_weather_reference_hours');
COMMIT;
