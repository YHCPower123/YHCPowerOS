BEGIN;
-- The sample for sites without a licence also carries the reference hours and correction coefficients of its province.
-- A sample that the owner has already changed stays as it is.
UPDATE public.data_grant SET kinds=ARRAY['prices','market','climate','experience','products'],revision=revision+1,updated_at=now()
WHERE sample AND revision=1;
INSERT INTO public.schema_migration(version) VALUES('000174_data_sample_experience');
COMMIT;
