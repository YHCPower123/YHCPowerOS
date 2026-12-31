BEGIN;
-- What people typed and the saved forecasts have no other copy.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.post_review_forecast) OR EXISTS(SELECT 1 FROM public.post_review_month) THEN RAISE EXCEPTION 'POST_REVIEW_RECORDS_EXIST'; END IF;
END $$;
DROP TABLE public.post_review,public.post_review_forecast,public.post_review_month,public.post_review_year,public.post_review_result,public.post_review_setting;
DELETE FROM public.schema_migration WHERE version='000197_post_review';
COMMIT;
