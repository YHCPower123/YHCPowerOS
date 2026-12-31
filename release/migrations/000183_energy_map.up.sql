BEGIN;
-- 新能源地图: grid, plants, storage and loads of the country, checked by the staff and published in files per province.
-- What a map may not show is not stored either: no nuclear plants, no position finer than a thousandth of a degree (about
-- 100 m, hence whole numbers), and no sizes of stations and power plants.

CREATE TABLE public.energy_map_item (
 item_no bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 country_code text NOT NULL DEFAULT 'CN' CHECK(country_code ~ '^[A-Z]{2}$'),
 content text NOT NULL,
 kind text NOT NULL,
 name text NOT NULL DEFAULT '' CHECK(length(name)<=80),
 province text NOT NULL CHECK(province ~ '^[0-9]{2}0000$'),
 city text NOT NULL DEFAULT '' CHECK(city ~ '^([0-9]{6})?$'),
 county text NOT NULL DEFAULT '' CHECK(county ~ '^([0-9]{6})?$'),
 -- A line that goes on into other provinces is drawn there too.
 also_in text[] NOT NULL DEFAULT '{}' CHECK(cardinality(also_in)<=12),
 -- Thousandths of a degree, WGS 84. A line keeps x, y, x, y, … in `shape`.
 x integer CHECK(x BETWEEN 70000 AND 140000), y integer CHECK(y BETWEEN 3000 AND 56000),
 shape integer[],
 exact boolean NOT NULL DEFAULT true,
 voltage_kv integer CHECK(voltage_kv BETWEEN 1 AND 1200),
 power_kw numeric(14,2) CHECK(power_kw>=0), energy_kwh numeric(16,2) CHECK(energy_kwh>=0),
 status text NOT NULL DEFAULT 'RUNNING' CHECK(status IN ('RUNNING','BUILDING','PLANNED','STOPPED')),
 start_year integer CHECK(start_year BETWEEN 1880 AND 2100),
 remark text NOT NULL DEFAULT '' CHECK(length(remark)<=200),
 source text NOT NULL CHECK(length(source) BETWEEN 1 AND 120), source_date date,
 -- PUBLIC: open data. OPEN_LINES: shapes under the share-alike licence of OpenStreetMap, handed on apart from everything else.
 -- USER: given by users under the contributor terms. PARTNER: provided by contract. A user's own stations never come here.
 licence text NOT NULL CHECK(licence IN ('PUBLIC','OPEN_LINES','USER','PARTNER')),
 reliability text NOT NULL DEFAULT 'SOURCE' CHECK(reliability IN ('CHECKED','SOURCE','ESTIMATE')),
 shown boolean NOT NULL DEFAULT true,
 -- Changed by hand here: a later import of the same source leaves it alone.
 edited boolean NOT NULL DEFAULT false,
 source_key text CHECK(length(source_key) BETWEEN 1 AND 80),
 created_at timestamptz NOT NULL DEFAULT now(), changed_at timestamptz NOT NULL DEFAULT now(),
 changed_by text NOT NULL DEFAULT '',
 CHECK((content,kind) IN (('LINE','LINE'),('STATION','STATION'),('STORAGE','GRID_STORAGE'),('STORAGE','CI_STORAGE'),('LOAD','CI_LOAD'),('LOAD','CHARGER'),
  ('PLANT','COAL'),('PLANT','GAS'),('PLANT','HYDRO'),('PLANT','WIND'),('PLANT','SOLAR'),('PLANT','CI_SOLAR'),('PLANT','BIOMASS'),('PLANT','WASTE'),('PLANT','OTHER'))),
 CHECK(CASE WHEN content='LINE' THEN shape IS NOT NULL AND cardinality(shape) BETWEEN 4 AND 20000 AND cardinality(shape)%2=0 ELSE shape IS NULL AND x IS NOT NULL AND y IS NOT NULL END),
 CHECK(content NOT IN ('LINE','STATION') OR voltage_kv IS NOT NULL),
 CHECK((power_kw IS NULL AND energy_kwh IS NULL) OR content IN ('STORAGE','LOAD') OR kind='CI_SOLAR')
);
CREATE UNIQUE INDEX energy_map_item_source ON public.energy_map_item(content,source_key) WHERE source_key IS NOT NULL;
CREATE INDEX energy_map_item_place ON public.energy_map_item(content,province,city);
CREATE INDEX energy_map_item_changed ON public.energy_map_item(changed_at);

-- What was before each change by hand or import, and what was removed.
CREATE TABLE public.energy_map_history (
 history_no bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 item_no bigint NOT NULL, province text NOT NULL,
 action text NOT NULL CHECK(action IN ('CHANGE','REMOVE')),
 before jsonb NOT NULL, by_name text NOT NULL DEFAULT '', at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX energy_map_history_item ON public.energy_map_history(item_no,history_no DESC);
CREATE INDEX energy_map_history_removed ON public.energy_map_history(at) WHERE action='REMOVE';

-- Totals of a province, city or county: what nobody lists one by one.
CREATE TABLE public.energy_map_figure (
 region text NOT NULL CHECK(region ~ '^[0-9]{6}$'),
 figure text NOT NULL CHECK(figure IN ('PV_CI_KW','PV_HOME_COUNT','PV_HOME_KW','WIND_DISTRIBUTED_KW','STORAGE_HOME_KWH','POPULATION','POWER_USE_KWH','HOME_USE_KWH','CHARGER_COUNT')),
 value numeric(20,2) NOT NULL CHECK(value>=0),
 as_of date NOT NULL, source text NOT NULL CHECK(length(source) BETWEEN 1 AND 120),
 licence text NOT NULL CHECK(licence IN ('PUBLIC','USER','PARTNER')),
 changed_at timestamptz NOT NULL DEFAULT now(), changed_by text NOT NULL DEFAULT '',
 PRIMARY KEY(region,figure)
);

-- The industry: what the map says about a company of industry_company. Where it is shown is the middle of its county.
-- Only companies that are CHECKED there reach users.
CREATE TABLE public.energy_map_company (
 company_id uuid PRIMARY KEY REFERENCES public.industry_company(company_id),
 category text NOT NULL CHECK(category IN ('MAKING','INVESTING','BUILDING','SERVICE')),
 products text NOT NULL DEFAULT '' CHECK(length(products)<=200),
 region text NOT NULL CHECK(region ~ '^[0-9]{6}$'),
 -- Provinces it works in; none means the whole country.
 serves text[] NOT NULL DEFAULT '{}' CHECK(cardinality(serves)<=40),
 website text NOT NULL DEFAULT '' CHECK(website ~ '^(https?://.{1,200})?$'),
 phone text NOT NULL DEFAULT '' CHECK(length(phone)<=40),
 source text NOT NULL CHECK(length(source) BETWEEN 1 AND 120), source_date date,
 licence text NOT NULL CHECK(licence IN ('PUBLIC','USER','PARTNER')),
 shown boolean NOT NULL DEFAULT true,
 changed_at timestamptz NOT NULL DEFAULT now(), changed_by text NOT NULL DEFAULT ''
);
CREATE INDEX energy_map_company_place ON public.energy_map_company(region,category);

CREATE TABLE public.energy_map_batch (
 batch_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 file_name text NOT NULL DEFAULT '' CHECK(length(file_name)<=120),
 status text NOT NULL DEFAULT 'PREVIEW' CHECK(status IN ('PREVIEW','APPLIED')),
 counts jsonb NOT NULL DEFAULT '{}',
 by_id uuid, by_name text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(), applied_at timestamptz
);
-- Kept until the batch is applied or taken back.
CREATE TABLE public.energy_map_batch_row (
 batch_id uuid NOT NULL REFERENCES public.energy_map_batch(batch_id) ON DELETE CASCADE,
 row_no integer NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('NEW','CHANGED','SAME','KEPT','NEAR','PROBLEM')),
 message text NOT NULL DEFAULT '', record jsonb NOT NULL, item_no bigint,
 PRIMARY KEY(batch_id,row_no)
);
CREATE INDEX energy_map_batch_row_outcome ON public.energy_map_batch_row(batch_id,outcome,row_no);

-- What users load. A file keeps its content for good; a new one gets a new digest.
CREATE TABLE public.energy_map_file (
 name text NOT NULL CHECK(name ~ '^(totals|backbone|companies|(lines|places)-[0-9]{6})$'),
 digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{32}$'),
 data bytea NOT NULL,
 PRIMARY KEY(name,digest)
);
CREATE TABLE public.energy_map_publication (
 version integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 files jsonb NOT NULL CHECK(jsonb_typeof(files)='object'),
 counts jsonb NOT NULL, settings jsonb NOT NULL,
 published_at timestamptz NOT NULL DEFAULT now(), by_id uuid, by_name text NOT NULL DEFAULT ''
);
CREATE TRIGGER publication_clock_energy_map AFTER INSERT ON public.energy_map_publication
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('ENERGY_MAP');

CREATE TABLE public.energy_map_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 revision integer NOT NULL DEFAULT 1, content jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(), by_name text NOT NULL DEFAULT ''
);
INSERT INTO public.energy_map_settings(content) VALUES('{"exampleProvince":"370000","backboneKv":500,
 "levels":{"VISITOR":"TOTALS","REGISTERED":"BACKBONE","OEM":"FULL","TEAM_OEM":"FULL"}}');

-- How much one person read on one day, so that nobody copies the whole country.
CREATE TABLE public.energy_map_use (
 user_id uuid NOT NULL REFERENCES public.product_user_account(user_id) ON DELETE CASCADE,
 day date NOT NULL, files integer NOT NULL DEFAULT 0, details integer NOT NULL DEFAULT 0,
 PRIMARY KEY(user_id,day)
);

-- What users add or correct, by form and with proof. Nothing here is on the map before the staff accept it.
CREATE TABLE public.energy_map_contribution (
 contribution_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES public.product_user_account(user_id) ON DELETE CASCADE,
 action text NOT NULL CHECK(action IN ('ADD','CORRECT','GONE')),
 item_no bigint, record jsonb NOT NULL CHECK(jsonb_typeof(record)='object' AND length(record::text)<=8192),
 proof text NOT NULL CHECK(length(proof) BETWEEN 1 AND 500),
 terms text NOT NULL CHECK(length(terms) BETWEEN 1 AND 40),
 state text NOT NULL DEFAULT 'WAITING' CHECK(state IN ('WAITING','ACCEPTED','REFUSED')),
 answer text NOT NULL DEFAULT '' CHECK(length(answer)<=200),
 created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz, decided_by text NOT NULL DEFAULT '',
 CHECK((action='ADD')=(item_no IS NULL)), CHECK((state='WAITING')=(decided_at IS NULL))
);
CREATE INDEX energy_map_contribution_waiting ON public.energy_map_contribution(created_at) WHERE state='WAITING';

-- A company that takes over its own entry, has it corrected or wants to be left out. Opened together with the contributions.
CREATE TABLE public.energy_map_company_request (
 request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.industry_company(company_id),
 user_id uuid NOT NULL REFERENCES public.product_user_account(user_id) ON DELETE CASCADE,
 action text NOT NULL CHECK(action IN ('CLAIM','CORRECT','WITHDRAW')),
 content text NOT NULL CHECK(length(content) BETWEEN 1 AND 500),
 state text NOT NULL DEFAULT 'WAITING' CHECK(state IN ('WAITING','ACCEPTED','REFUSED')),
 answer text NOT NULL DEFAULT '' CHECK(length(answer)<=200),
 created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz, decided_by text NOT NULL DEFAULT '',
 CHECK((state='WAITING')=(decided_at IS NULL))
);

DO $$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['item','history','figure','batch','batch_row','file','publication','settings','use','contribution','company','company_request'] LOOP
  EXECUTE format('ALTER TABLE public.energy_map_%s OWNER TO yhcpower_app',name);
  EXECUTE format('REVOKE ALL ON public.energy_map_%s FROM PUBLIC,yhcpower_runtime',name);
 END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.energy_map_item,public.energy_map_figure,public.energy_map_batch,public.energy_map_batch_row,public.energy_map_file TO yhcpower_runtime;
GRANT SELECT,INSERT ON public.energy_map_history,public.energy_map_publication TO yhcpower_runtime;
GRANT SELECT,UPDATE ON public.energy_map_settings TO yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE ON public.energy_map_use,public.energy_map_contribution,public.energy_map_company,public.energy_map_company_request TO yhcpower_runtime;

-- The map stays out of sight until the owner opens it in 用户权限与云端项目.
CREATE FUNCTION pg_temp.with_energy_map(content jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN content->'modules' IS NOT NULL AND NOT content->'modules' ? 'energy-map'
  THEN jsonb_set(CASE WHEN content->'rules' @> '[{"key":"hidden"}]' THEN content
    ELSE jsonb_set(content,'{rules}',content->'rules' || '[{"key":"hidden","name":"地图暂不开放","levels":{"VISITOR":"HIDE","REGISTERED":"HIDE","OEM":"HIDE","TEAM_OEM":"HIDE"}}]') END,
   '{modules,energy-map}','{"desktop":"hidden","web":"hidden"}') ELSE content END
$$;
INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content,note)
SELECT s.country_code,s.rule_key,(SELECT max(x.published_revision)+1 FROM public.calculation_rule_release x WHERE x.country_code=s.country_code AND x.rule_key=s.rule_key),
 pg_temp.with_energy_map(r.content),'增加新能源地图，暂不开放'
FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
WHERE s.rule_key='ACCOUNT_ACCESS' AND pg_temp.with_energy_map(r.content)<>r.content;
UPDATE public.calculation_rule_state s SET revision=revision+1,updated_at=now(),draft=pg_temp.with_energy_map(draft),
 published_revision=(SELECT max(x.published_revision) FROM public.calculation_rule_release x WHERE x.country_code=s.country_code AND x.rule_key=s.rule_key)
WHERE s.rule_key='ACCOUNT_ACCESS' AND s.published_revision IS NOT NULL;
INSERT INTO public.schema_migration(version) VALUES('000183_energy_map');
COMMIT;
