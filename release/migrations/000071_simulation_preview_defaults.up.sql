BEGIN;
CREATE TABLE public.simulation_preview_defaults (
    model_code text PRIMARY KEY CHECK(model_code IN ('PV','STORAGE')),
    revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
    defaults jsonb NOT NULL CHECK(jsonb_typeof(defaults)='object'),
    updated_by uuid NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.simulation_preview_defaults OWNER TO yhcpower_app;
REVOKE ALL ON public.simulation_preview_defaults FROM PUBLIC;
REVOKE DELETE ON TABLE public.simulation_preview_defaults FROM yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE ON public.simulation_preview_defaults TO yhcpower_runtime;
-- No preset is invented here. The authorized 30% change is an explicit save.
INSERT INTO public.schema_migration(version) VALUES('000071_simulation_preview_defaults');
COMMIT;
