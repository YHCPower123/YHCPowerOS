BEGIN;
ALTER TABLE public.wind_regional_parameter
 ADD COLUMN reference_region_name text,
 ADD COLUMN reference_hours numeric,
 ADD COLUMN reference_statistics_year integer,
 ADD COLUMN reference_precision text,
 ADD CONSTRAINT wind_reference_hours_complete CHECK (
  (reference_region_name IS NULL AND reference_hours IS NULL AND reference_statistics_year IS NULL AND reference_precision IS NULL)
  OR (reference_region_name IS NOT NULL AND reference_hours IS NOT NULL AND reference_statistics_year IS NOT NULL AND reference_precision IS NOT NULL
   AND length(reference_region_name) BETWEEN 1 AND 100 AND btrim(reference_region_name)=reference_region_name
   AND reference_hours>0 AND reference_hours<=8760 AND scale(reference_hours)<=24
   AND reference_statistics_year BETWEEN 1 AND 9999
   AND length(reference_precision) BETWEEN 1 AND 200 AND btrim(reference_precision)=reference_precision));
INSERT INTO public.schema_migration(version) VALUES('000077_wind_reference_hours');
COMMIT;
