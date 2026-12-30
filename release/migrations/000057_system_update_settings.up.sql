BEGIN;
CREATE TABLE public.system_update_settings (
    singleton boolean PRIMARY KEY DEFAULT TRUE CHECK(singleton=TRUE),
    revision bigint NOT NULL CHECK(revision>0),
    startup_delay_minutes bigint NOT NULL CHECK(startup_delay_minutes>=0),
    check_mode text NOT NULL CHECK(check_mode IN ('EVERY_STARTUP','INTERVAL_DAYS')),
    interval_days bigint,
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK((check_mode='EVERY_STARTUP' AND interval_days IS NULL)
       OR (check_mode='INTERVAL_DAYS' AND interval_days>0 AND interval_days IS NOT NULL))
);
INSERT INTO public.system_update_settings(singleton,revision,startup_delay_minutes,check_mode,interval_days)
VALUES(TRUE,1,10,'EVERY_STARTUP',NULL);
REVOKE ALL ON public.system_update_settings FROM PUBLIC;
GRANT SELECT,UPDATE ON public.system_update_settings TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000057_system_update_settings');
COMMIT;
