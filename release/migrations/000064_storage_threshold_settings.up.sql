BEGIN;
CREATE TABLE public.storage_threshold_settings (
    singleton boolean PRIMARY KEY DEFAULT TRUE CHECK(singleton=TRUE),
    revision bigint NOT NULL CHECK(revision>0),
    default_ratio numeric NOT NULL CHECK(scale(default_ratio)<=4
        AND default_ratio NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)),
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.storage_threshold_settings(singleton,revision,default_ratio)
VALUES(TRUE,1,0.6);
REVOKE ALL ON public.storage_threshold_settings FROM PUBLIC;
GRANT SELECT,UPDATE ON public.storage_threshold_settings TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000064_storage_threshold_settings');
COMMIT;
