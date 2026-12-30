BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.wind_regional_parameter WHERE reference_hours IS NOT NULL) THEN
  RAISE EXCEPTION 'WIND_REFERENCE_HOURS_ROLLBACK_REQUIRES_DATA_PRESERVATION';
 END IF;
END $$;
ALTER TABLE public.wind_regional_parameter DROP CONSTRAINT wind_reference_hours_complete,
 DROP COLUMN reference_region_name,DROP COLUMN reference_hours,DROP COLUMN reference_statistics_year,DROP COLUMN reference_precision;
DELETE FROM public.schema_migration WHERE version='000077_wind_reference_hours';
COMMIT;
