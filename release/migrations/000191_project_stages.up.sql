BEGIN;
-- One record per project for its whole life. A project can begin at any stage: planning (收资方案), building (工程建设),
-- running (运维能碳) or as an asset (资产化); the stages before and after are added when they are needed.
-- Where the project is, is kept here once; the map and the project hall read it from here.
ALTER TABLE public.platform_project
 ADD COLUMN region_code text CHECK(region_code ~ '^[0-9]{6,12}$'),
 ADD COLUMN longitude numeric(9,6) CHECK(longitude BETWEEN -180 AND 180),
 ADD COLUMN latitude numeric(8,6) CHECK(latitude BETWEEN -90 AND 90),
 -- Who confirmed the spot on the map, and when.
 ADD COLUMN placed_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 ADD COLUMN placed_at timestamptz,
 ADD CONSTRAINT platform_project_spot CHECK((longitude IS NULL)=(latitude IS NULL));
CREATE TABLE public.project_stage (
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 stage text NOT NULL CHECK(stage IN ('PLAN','BUILD','RUN','ASSET')),
 opened_at timestamptz NOT NULL DEFAULT now(),
 opened_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 -- Opened after a later stage already existed: what is entered here was added afterwards (后补).
 late boolean NOT NULL DEFAULT false,
 PRIMARY KEY(project_id,stage)
);
ALTER TABLE public.project_stage OWNER TO yhcpower_app;
REVOKE ALL ON public.project_stage FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT ON public.project_stage TO yhcpower_runtime;
-- The projects that exist already are running ones: they came with the electricity ledger.
INSERT INTO public.project_stage(project_id,stage,opened_at) SELECT project_id,'RUN',created_at FROM public.platform_project;
INSERT INTO public.schema_migration(version) VALUES('000191_project_stages');
COMMIT;
