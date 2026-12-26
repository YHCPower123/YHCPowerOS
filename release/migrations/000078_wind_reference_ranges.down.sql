BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.wind_regional_parameter WHERE reference_hours_range IS NOT NULL OR reference_range_source IS NOT NULL) THEN
  RAISE EXCEPTION 'WIND_REFERENCE_RANGES_ROLLBACK_REQUIRES_DATA_PRESERVATION';
 END IF;
END $$;
ALTER TABLE public.wind_regional_parameter DROP CONSTRAINT wind_reference_range_complete,
 DROP COLUMN reference_hours_range, DROP COLUMN reference_range_source;
DELETE FROM public.schema_migration WHERE version='000078_wind_reference_ranges';
COMMIT;
