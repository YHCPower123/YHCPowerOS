BEGIN;
-- The electricity ledger: one number per project on the whole platform, companies, meters, who owns the electricity
-- from when on, one signed record per 15 minutes, and the carbon of every month worked out from them.
-- Records, rights, day sums, factors and booked months are only ever added.

-- Shared with the map of the industry: extend this table there, do not make a second one.
CREATE TABLE public.industry_company (
 company_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 country_code text NOT NULL DEFAULT 'CN' CHECK(country_code ~ '^[A-Z]{2}$'),
 -- 统一社会信用代码. Unknown for some companies and for those abroad.
 credit_code text CHECK(credit_code ~ '^[0-9A-Z]{4,40}$'),
 full_name text NOT NULL CHECK(length(btrim(full_name)) BETWEEN 1 AND 120),
 -- Nothing that is UNCHECKED may be shown to the public.
 check_level text NOT NULL DEFAULT 'UNCHECKED' CHECK(check_level IN ('UNCHECKED','CHECKED')),
 sample boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(country_code<>'CN' OR credit_code IS NULL OR length(credit_code)=18)
);
CREATE UNIQUE INDEX industry_company_code ON public.industry_company(country_code,credit_code) WHERE credit_code IS NOT NULL;

CREATE SEQUENCE public.platform_project_number START 1001;
CREATE TABLE public.platform_project (
 project_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_code text NOT NULL UNIQUE CHECK(project_code ~ '^(YP|SL)[0-9]{8}$'),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 60),
 kind text NOT NULL CHECK(kind IN ('CI','GROUND','WIND','STORAGE','CHARGING','HOUSEHOLD','MIXED')),
 place text NOT NULL DEFAULT '' CHECK(length(place)<=80),
 pv_kw numeric(14,3) NOT NULL DEFAULT 0 CHECK(pv_kw>=0),
 wind_kw numeric(14,3) NOT NULL DEFAULT 0 CHECK(wind_kw>=0),
 storage_kwh numeric(14,3) NOT NULL DEFAULT 0 CHECK(storage_kwh>=0),
 sample boolean NOT NULL DEFAULT false,
 -- The account that sees the project; the ledger outlives the account.
 owner_user_id uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(sample=(project_code LIKE 'SL%')),
 CHECK(NOT sample OR owner_user_id IS NULL)
);
CREATE INDEX platform_project_owner ON public.platform_project(owner_user_id) WHERE owner_user_id IS NOT NULL;

CREATE TABLE public.power_meter (
 meter_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE RESTRICT,
 -- Which running total of the meter this is. IN and OUT are seen from the project: bought and sold.
 role text NOT NULL CHECK(role IN ('PV','IN','OUT','CHARGE','DISCHARGE','LOAD')),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 60),
 meter_no text NOT NULL CHECK(meter_no ~ '^[0-9A-Za-z-]{4,40}$'),
 ratio integer NOT NULL DEFAULT 1 CHECK(ratio BETWEEN 1 AND 1000000),
 -- Until when the last official check of the meter is valid.
 checked_until date,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,role),
 UNIQUE(project_id,meter_no,role)
);

-- Who owns the electricity of a project from a day on. `body` is the exact text that the fingerprint is made of.
CREATE TABLE public.power_right (
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE RESTRICT,
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 valid_from timestamptz NOT NULL,
 body text NOT NULL CHECK(length(body)<=20000),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(project_id,fingerprint),
 UNIQUE(project_id,valid_from)
);

-- The public halves of the keys that records are signed with. The private half stays in the collector at the station.
-- Only the made-up stations keep theirs here, because nobody else could write their records; it proves nothing.
CREATE TABLE public.power_key (
 key_id text PRIMARY KEY CHECK(key_id ~ '^[0-9a-f]{16}$'),
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE RESTRICT,
 algorithm text NOT NULL CHECK(algorithm IN ('Ed25519','SM2')),
 public_key text NOT NULL CHECK(public_key ~ '^[0-9a-f]{64,200}$'),
 sample_private_key text,
 valid_from timestamptz NOT NULL DEFAULT now(),
 valid_to timestamptz
);

CREATE TABLE public.power_entry (
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE RESTRICT,
 seq bigint NOT NULL CHECK(seq>0),
 day date NOT NULL,
 start_at timestamptz NOT NULL,
 end_at timestamptz NOT NULL,
 -- A later record may take the place of an earlier one; both stay.
 replaces bigint,
 -- The exact text that was signed.
 body text NOT NULL CHECK(length(body)<=8000),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 key_id text NOT NULL REFERENCES public.power_key(key_id) ON DELETE RESTRICT,
 signature text NOT NULL CHECK(signature ~ '^[0-9a-f]{128}$'),
 received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(project_id,seq),
 CHECK(end_at>start_at),
 CHECK(replaces IS NULL OR replaces<seq),
 FOREIGN KEY(project_id,replaces) REFERENCES public.power_entry(project_id,seq)
);
CREATE UNIQUE INDEX power_entry_time ON public.power_entry(project_id,start_at) WHERE replaces IS NULL;
CREATE UNIQUE INDEX power_entry_replaces ON public.power_entry(project_id,replaces) WHERE replaces IS NOT NULL;
CREATE INDEX power_entry_day ON public.power_entry(project_id,day,seq);

-- Meter readings of every record, to find the record that a single kWh belongs to. Taken from `body`.
CREATE TABLE public.power_reading (
 project_id uuid NOT NULL,
 seq bigint NOT NULL,
 role text NOT NULL CHECK(role IN ('PV','IN','OUT','CHARGE','DISCHARGE','LOAD')),
 start_wh bigint NOT NULL CHECK(start_wh>=0),
 end_wh bigint NOT NULL CHECK(end_wh>=start_wh),
 PRIMARY KEY(project_id,role,seq),
 FOREIGN KEY(project_id,seq) REFERENCES public.power_entry(project_id,seq) ON DELETE RESTRICT
);
CREATE INDEX power_reading_find ON public.power_reading(project_id,role,end_wh);

-- One line per finished day: the fingerprint over all its records, and what the day adds up to.
CREATE TABLE public.power_day (
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE RESTRICT,
 day date NOT NULL,
 -- A correction that arrives later gives the day a new revision.
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 records integer NOT NULL CHECK(records>0),
 last_seq bigint NOT NULL,
 root text NOT NULL CHECK(root ~ '^[0-9a-f]{64}$'),
 sums jsonb NOT NULL CHECK(jsonb_typeof(sums)='object'),
 -- Given by an outside time-stamping service; none is connected yet.
 outside_proof jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(project_id,day,revision)
);

-- The grid company's bill of a month, to compare with the meters.
CREATE TABLE public.power_bill (
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE RESTRICT,
 month date NOT NULL CHECK(extract(day FROM month)=1),
 bought_wh bigint NOT NULL CHECK(bought_wh>=0),
 sold_wh bigint NOT NULL CHECK(sold_wh>=0),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(project_id,month)
);

-- Emission factors as they were used. The maintained list is province_carbon_reference; a copy stays here for good.
CREATE TABLE public.power_carbon_factor (
 fingerprint text PRIMARY KEY CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 body text NOT NULL CHECK(length(body)<=4000),
 created_at timestamptz NOT NULL DEFAULT now()
);

-- One line per finished month. A correction gives the month a new revision; the earlier ones stay.
CREATE TABLE public.power_carbon_month (
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE RESTRICT,
 month date NOT NULL CHECK(extract(day FROM month)=1),
 revision integer NOT NULL CHECK(revision>0),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 body text NOT NULL CHECK(length(body)<=40000),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(project_id,month,revision)
);

-- Green certificates: sold ones take the electricity out of the owner's sum, used ones lower the buyer's emissions.
-- The same certificate cannot be entered twice on the whole platform.
CREATE TABLE public.power_green_use (
 project_id uuid NOT NULL REFERENCES public.platform_project(project_id) ON DELETE RESTRICT,
 month date NOT NULL CHECK(extract(day FROM month)=1),
 kind text NOT NULL CHECK(kind IN ('CERT_SOLD','CERT_USED')),
 wh bigint NOT NULL CHECK(wh>0 AND wh%1000000=0),
 document text NOT NULL CHECK(length(btrim(document)) BETWEEN 1 AND 120),
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT power_green_use_document PRIMARY KEY(kind,document)
);
CREATE INDEX power_green_use_project ON public.power_green_use(project_id,month);

CREATE FUNCTION public.power_ledger_fixed() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN RAISE EXCEPTION 'POWER_LEDGER_IS_FIXED'; END $$;
ALTER FUNCTION public.power_ledger_fixed() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.power_ledger_fixed() FROM PUBLIC;
DO $$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['power_entry','power_reading','power_right','power_carbon_factor','power_carbon_month'] LOOP
  EXECUTE 'CREATE TRIGGER power_ledger_fixed BEFORE UPDATE OR DELETE ON public.'||name||' FOR EACH ROW EXECUTE FUNCTION public.power_ledger_fixed()';
  EXECUTE 'CREATE TRIGGER power_ledger_kept BEFORE TRUNCATE ON public.'||name||' FOR EACH STATEMENT EXECUTE FUNCTION public.power_ledger_fixed()';
 END LOOP;
 FOREACH name IN ARRAY ARRAY['industry_company','platform_project','power_meter','power_right','power_key','power_entry','power_reading','power_day','power_bill','power_carbon_factor','power_carbon_month','power_green_use'] LOOP
  EXECUTE 'ALTER TABLE public.'||name||' OWNER TO yhcpower_app';
  EXECUTE 'REVOKE ALL ON public.'||name||' FROM PUBLIC,yhcpower_runtime';
 END LOOP;
END $$;
ALTER SEQUENCE public.platform_project_number OWNER TO yhcpower_app;
REVOKE ALL ON SEQUENCE public.platform_project_number FROM PUBLIC,yhcpower_runtime;
GRANT USAGE ON SEQUENCE public.platform_project_number TO yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE ON public.industry_company,public.platform_project,public.power_meter,public.power_bill TO yhcpower_runtime;
GRANT SELECT,INSERT,DELETE ON public.power_green_use TO yhcpower_runtime;
GRANT SELECT,INSERT ON public.power_carbon_factor,public.power_carbon_month,public.power_right,public.power_key,public.power_entry,public.power_reading,public.power_day TO yhcpower_runtime;
-- The runtime role does not read the accounts themselves; this names only those that have a project.
CREATE FUNCTION public.power_ledger_owners() RETURNS TABLE(user_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT u.user_id,u.display_name::text FROM public.product_user_account u
 WHERE EXISTS(SELECT 1 FROM public.platform_project p WHERE p.owner_user_id=u.user_id)
$$;
ALTER FUNCTION public.power_ledger_owners() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.power_ledger_owners() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.power_ledger_owners() TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000182_power_ledger');
COMMIT;
