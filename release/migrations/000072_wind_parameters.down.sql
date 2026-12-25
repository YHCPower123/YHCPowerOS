BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.wind_parameter_state)
    OR EXISTS(SELECT 1 FROM public.wind_parameter_change)
    OR EXISTS(SELECT 1 FROM public.wind_parameter_clock WHERE revision<>0) THEN
  RAISE EXCEPTION 'WIND_PARAMETERS_SAVED_DATA_REFUSES_DOWNGRADE';
 END IF;
END $$;
DROP TABLE public.wind_parameter_change,public.wind_parameter_clock;
DROP TABLE public.wind_product_curve,public.wind_product_profile,public.wind_regional_parameter;
DROP TABLE public.wind_parameter_state;
DELETE FROM public.schema_migration WHERE version='000072_wind_parameters';
COMMIT;
