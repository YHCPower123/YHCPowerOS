BEGIN;
DO $$
BEGIN
    IF EXISTS(SELECT 1 FROM public.storage_threshold_settings
              WHERE revision<>1 OR default_ratio<>0.6 OR updated_by IS NOT NULL) THEN
        RAISE EXCEPTION 'Refusing to remove maintained storage threshold settings';
    END IF;
END;
$$;
DROP TABLE public.storage_threshold_settings;
DELETE FROM public.schema_migration WHERE version='000064_storage_threshold_settings';
COMMIT;
