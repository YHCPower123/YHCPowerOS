BEGIN;
-- 后评估: what a project makes and earns against what its calculation forecast. Only written down; nothing here changes the resource data
-- (参考值, 修正系数), and the calculation itself never runs on the server.
CREATE TABLE public.post_review_forecast (
 forecast_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 version integer NOT NULL CHECK(version BETWEEN 1 AND 200),
 -- CALCULATION: taken over from a 测算项目 of whoever saved it. HAND: only a yearly figure, typed.
 source text NOT NULL CHECK(source IN ('CALCULATION','HAND')),
 body jsonb NOT NULL CHECK(jsonb_typeof(body)='object' AND pg_column_size(body)<=32768),
 created_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,version),
 UNIQUE(project_id,forecast_id)
);
-- What the page rests on: the forecast that was chosen and the first day of operation.
CREATE TABLE public.post_review (
 project_id uuid PRIMARY KEY REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 forecast_id uuid,
 start_day date CHECK(start_day BETWEEN DATE '2000-01-01' AND DATE '2099-12-31'),
 changed_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(project_id,forecast_id) REFERENCES public.post_review_forecast(project_id,forecast_id)
);
-- What was typed for a month. A change is a new line; the last one counts.
CREATE TABLE public.post_review_month (
 line_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 month date NOT NULL CHECK(extract(day FROM month)=1),
 generation_wh bigint CHECK(generation_wh BETWEEN 0 AND 1000000000000000),
 self_wh bigint CHECK(self_wh BETWEEN 0 AND generation_wh),
 received_fen bigint CHECK(received_fen BETWEEN 0 AND 1000000000000000),
 -- Somebody saw that hours are missing and wants the month in the comparison all the same.
 included boolean NOT NULL DEFAULT false,
 created_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(self_wh IS NULL OR generation_wh IS NOT NULL)
);
CREATE INDEX post_review_month_project ON public.post_review_month(project_id,month,line_id DESC);
-- The causes that the user ticked for a year of operation.
CREATE TABLE public.post_review_year (
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 year integer NOT NULL CHECK(year BETWEEN 1 AND 60),
 causes text[] NOT NULL DEFAULT '{}' CHECK(causes <@ ARRAY['CURTAILED','FAULT','SHADE','DIRT','WEATHER','DATA']),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=500),
 changed_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(project_id,year)
);
-- The sums of a project as its page last showed them, so that the summary of the admin adds up few numbers. Only of a forecast
-- that was calculated with our resource data, for solar or wind alone.
CREATE TABLE public.post_review_result (
 project_id uuid PRIMARY KEY REFERENCES public.platform_project(project_id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('PV','WIND')),
 months integer NOT NULL CHECK(months>0),
 real_wh bigint NOT NULL CHECK(real_wh>=0),
 forecast_wh bigint NOT NULL CHECK(forecast_wh>0),
 factor numeric(12,8) NOT NULL CHECK(factor>0),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.post_review_setting (
 one boolean PRIMARY KEY DEFAULT true CHECK(one),
 -- Up to `near` a result counts as 基本一致, from `far` on as 明显偏高 or 明显偏低.
 near_bps integer NOT NULL DEFAULT 500 CHECK(near_bps BETWEEN 100 AND 5000),
 far_bps integer NOT NULL DEFAULT 1500 CHECK(far_bps BETWEEN 100 AND 9000),
 -- Never one project alone.
 min_projects integer NOT NULL DEFAULT 3 CHECK(min_projects BETWEEN 2 AND 100),
 changed_by text NOT NULL DEFAULT '' CHECK(length(changed_by)<=120),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(near_bps<far_bps)
);
INSERT INTO public.post_review_setting DEFAULT VALUES;

DO $$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['post_review_forecast','post_review','post_review_month','post_review_year','post_review_result','post_review_setting'] LOOP
  EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',name);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,yhcpower_runtime',name);
  EXECUTE format('GRANT SELECT ON public.%I TO yhcpower_runtime',name);
 END LOOP;
END $$;
-- A saved forecast and a typed line stay as they are.
GRANT INSERT ON public.post_review_forecast,public.post_review_month,public.post_review,public.post_review_year,public.post_review_result TO yhcpower_runtime;
GRANT UPDATE(forecast_id,start_day,changed_by,updated_at) ON public.post_review TO yhcpower_runtime;
GRANT UPDATE(causes,note,changed_by,updated_at) ON public.post_review_year TO yhcpower_runtime;
GRANT UPDATE(kind,months,real_wh,forecast_wh,factor,updated_at),DELETE ON public.post_review_result TO yhcpower_runtime;
GRANT UPDATE(near_bps,far_bps,min_projects,changed_by,updated_at) ON public.post_review_setting TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000197_post_review');
COMMIT;
