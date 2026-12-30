BEGIN;
ALTER TABLE public.wind_regional_parameter
 ADD COLUMN reference_hours_range text,
 ADD COLUMN reference_range_source text,
 ADD CONSTRAINT wind_reference_range_complete CHECK (
  (reference_hours_range IS NULL AND reference_range_source IS NULL)
  OR (reference_hours_range IS NOT NULL AND reference_range_source IS NOT NULL AND reference_region_name IS NOT NULL
   AND length(reference_hours_range) BETWEEN 1 AND 200 AND btrim(reference_hours_range)=reference_hours_range
   AND length(reference_range_source) BETWEEN 1 AND 1000 AND btrim(reference_range_source)=reference_range_source));
INSERT INTO public.schema_migration(version) VALUES('000078_wind_reference_ranges');
COMMIT;
