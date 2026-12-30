BEGIN;
-- Dedicated typed WIND catalog facts, not product-table defaults or a generic
-- parameter map. Draft and current projections have the same typed shape.
CREATE TABLE public.wind_parameter_state (
 country_code text NOT NULL CHECK(country_code ~ '^[A-Z]{2}$'),
 parameter_id text NOT NULL CHECK(parameter_id ~ '^[A-Za-z0-9][A-Za-z0-9_:.-]{0,119}$'),
 kind text NOT NULL CHECK(kind IN ('REGIONAL','CURVE','PROFILE')),
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 published_revision bigint,
 configuration_version uuid,
 content_sha256 text CHECK(content_sha256 ~ '^[a-f0-9]{64}$'),
 updated_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(country_code,parameter_id),
 CHECK((published_revision IS NULL AND configuration_version IS NULL AND content_sha256 IS NULL)
    OR (published_revision IS NOT NULL AND configuration_version IS NOT NULL AND content_sha256 IS NOT NULL))
);
CREATE TABLE public.wind_regional_parameter (
 country_code text NOT NULL,
 parameter_id text NOT NULL,
 projection text NOT NULL CHECK(projection IN ('DRAFT','PUBLISHED')),
 region_object_id uuid NOT NULL,
 region_code text NOT NULL,
 region_level text NOT NULL CHECK(region_level IN ('PROVINCE','CITY','COUNTY')),
 source_coefficient numeric NOT NULL CHECK(source_coefficient>=0 AND scale(source_coefficient)=6),
 calculation_coefficient numeric NOT NULL CHECK(calculation_coefficient=round(source_coefficient,4) AND scale(calculation_coefficient)=4),
 source_ref text NOT NULL,
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY(country_code,parameter_id,projection),
 FOREIGN KEY(country_code,parameter_id) REFERENCES public.wind_parameter_state ON DELETE CASCADE
);
CREATE UNIQUE INDEX wind_regional_current_key ON public.wind_regional_parameter(country_code,region_object_id)
 WHERE projection='PUBLISHED';
CREATE TABLE public.wind_product_profile (
 country_code text NOT NULL,
 parameter_id text NOT NULL,
 projection text NOT NULL CHECK(projection IN ('DRAFT','PUBLISHED')),
 product_id text NOT NULL CHECK(length(product_id) BETWEEN 1 AND 160 AND product_id=btrim(product_id)),
 product_configuration_code text NOT NULL,
 product_configuration_version text NOT NULL CHECK(length(product_configuration_version) BETWEEN 1 AND 160),
 profile_version text NOT NULL,
 hub_height_m numeric NOT NULL CHECK(hub_height_m>0),
 hub_height_status text NOT NULL CHECK(hub_height_status IN ('EXACT','APPROXIMATE_SOURCE_HEIGHT')),
 terrain_code text NOT NULL CHECK(terrain_code IN ('DISTRIBUTED_COMPOSITE_TERRAIN','CENTRALIZED_COMPOSITE_TERRAIN')),
 influence_factor numeric NOT NULL CHECK(influence_factor>0 AND scale(influence_factor)=4),
 provinces_passed integer NOT NULL CHECK(provinces_passed>=0),
 provinces_total integer NOT NULL CHECK(provinces_total>0 AND provinces_passed<=provinces_total),
 max_abs_relative_error numeric NOT NULL CHECK(max_abs_relative_error>=0),
 source_ref text NOT NULL,
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY(country_code,parameter_id,projection),
 FOREIGN KEY(country_code,parameter_id) REFERENCES public.wind_parameter_state ON DELETE CASCADE
);
CREATE UNIQUE INDEX wind_profile_current_key ON public.wind_product_profile(country_code,product_id,hub_height_m,terrain_code)
 WHERE projection='PUBLISHED';
CREATE TABLE public.wind_product_curve (
 country_code text NOT NULL,
 parameter_id text NOT NULL,
 projection text NOT NULL CHECK(projection IN ('DRAFT','PUBLISHED')),
 product_id text NOT NULL CHECK(length(product_id) BETWEEN 1 AND 160 AND product_id=btrim(product_id)),
 product_configuration_code text NOT NULL,
 product_configuration_version text NOT NULL CHECK(length(product_configuration_version) BETWEEN 1 AND 160),
 curve_version text NOT NULL,
 rated_power_kw numeric NOT NULL CHECK(rated_power_kw>0),
 cut_in_m_s numeric NOT NULL CHECK(cut_in_m_s>=0),
 rated_m_s numeric NOT NULL,
 cut_out_m_s numeric NOT NULL,
 evidence_grade text NOT NULL CHECK(evidence_grade IN ('A','B','C','D')),
 generation_method text NOT NULL,
 points jsonb NOT NULL CHECK(jsonb_typeof(points)='array' AND jsonb_array_length(points) BETWEEN 2 AND 10000),
 source_ref text NOT NULL,
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY(country_code,parameter_id,projection),
 FOREIGN KEY(country_code,parameter_id) REFERENCES public.wind_parameter_state ON DELETE CASCADE,
 CHECK(cut_in_m_s<rated_m_s AND rated_m_s<cut_out_m_s)
);
CREATE UNIQUE INDEX wind_curve_current_key ON public.wind_product_curve(country_code,product_id)
 WHERE projection='PUBLISHED';
CREATE TABLE public.wind_parameter_clock (
 country_code text PRIMARY KEY CHECK(country_code ~ '^[A-Z]{2}$'),
 revision bigint NOT NULL CHECK(revision BETWEEN 0 AND 9007199254740991)
);
-- Latest per-identity change index only, not another parameter/history store.
CREATE TABLE public.wind_parameter_change (
 country_code text NOT NULL,
 parameter_id text NOT NULL,
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 PRIMARY KEY(country_code,parameter_id),
 UNIQUE(country_code,revision)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['wind_parameter_state','wind_regional_parameter','wind_product_profile',
    'wind_product_curve','wind_parameter_clock','wind_parameter_change'] LOOP
  EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',t);
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC',t);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.%I TO yhcpower_runtime',t);
 END LOOP;
END $$;
INSERT INTO public.schema_migration(version) VALUES('000072_wind_parameters');
COMMIT;
