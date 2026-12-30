BEGIN ISOLATION LEVEL READ COMMITTED;
LOCK TABLE public.desktop_home_info IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000100_desktop_home_info'
       OR EXISTS (SELECT FROM public.desktop_home_info WHERE revision <> 1 OR updated_by IS NOT NULL) THEN
        RAISE EXCEPTION 'DESKTOP_HOME_INFO_ROLLBACK_WOULD_DISCARD_DATA';
    END IF;
END $$;

DROP TABLE public.desktop_home_info;
DELETE FROM public.schema_migration WHERE version='000100_desktop_home_info';
COMMIT;
