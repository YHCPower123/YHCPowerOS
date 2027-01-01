BEGIN;
-- 项目大厅 as a demonstration: a verified project is shown, others get access by a deposit or an invitation, quote, one is
-- chosen, and the 居间费 it pays to us is split by role. Money is written down here, never collected. Whole 分, basis points.
-- Not the ledger of 结算中心: that one is about companies with a contract and what their sites owe; here persons hold roles
-- of one project and money goes in both directions. The arithmetic is the same (settlement/rules.py, power_sale/rules.py).

-- Finance writes down receipts and payouts, and nothing else.
ALTER TABLE public.admin_staff DROP CONSTRAINT admin_staff_roles_check;
ALTER TABLE public.admin_staff ADD CONSTRAINT admin_staff_roles_check
 CHECK(cardinality(roles)>0 AND roles <@ ARRAY['DATA','RULES','PRODUCTS','CONTENT','OPERATIONS','CUSTOMERS','FINANCE']);

-- Roles, ratios, the fallback role, the bands of the platform fee, the days to pay and our bank account, all typed in the admin.
-- No numbers come with the program. What was published is never changed; a listing keeps the revision of the day it was signed.
CREATE TABLE public.hall_rule (
 rule_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 region_code text CHECK(region_code ~ '^[0-9]{6}$'), -- NULL: everywhere. Only that one is used now.
 content jsonb NOT NULL CHECK(jsonb_typeof(content)='object'),
 published_at timestamptz,
 changed_at timestamptz NOT NULL DEFAULT now(), changed_by text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX hall_rule_draft ON public.hall_rule(coalesce(region_code,'')) WHERE published_at IS NULL;

CREATE SEQUENCE public.hall_listing_number START 1001;
CREATE TABLE public.hall_listing (
 listing_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 listing_no text NOT NULL UNIQUE CHECK(listing_no ~ '^DT[0-9]{8}$'),
 project_id uuid REFERENCES public.platform_project(project_id) ON DELETE RESTRICT,
 -- An invented project, made with the button in the admin. It is in no other list of projects.
 sample_project jsonb,
 state text NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','CHECKING','LISTED','CHOSEN','SIGNED','COMPLETED','ENDED','WITHDRAWN')),
 sought text NOT NULL CHECK(sought IN ('INVEST','EPC','GOODS','OPERATE','OTHER')),
 brokerage_fen bigint NOT NULL CHECK(brokerage_fen BETWEEN 1 AND 100000000000),
 first_bps integer NOT NULL CHECK(first_bps BETWEEN 1 AND 10000),
 deposit_fen bigint NOT NULL CHECK(deposit_fen BETWEEN 1 AND 100000000000),
 quote_until date NOT NULL,
 note text NOT NULL DEFAULT '' CHECK(length(note)<=1000),
 -- The publisher says that the law does not demand a tender for it.
 no_tender boolean NOT NULL CHECK(no_tender),
 published_by uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 person text NOT NULL,
 answer text NOT NULL DEFAULT '' CHECK(length(answer)<=300), -- Why our staff sent it back.
 checked jsonb,                                              -- The project as our staff verified it.
 rule_id bigint REFERENCES public.hall_rule(rule_id),        -- Since signing.
 signed_on date,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((project_id IS NULL)=(sample_project IS NOT NULL)),
 CHECK((signed_on IS NULL)=(rule_id IS NULL)), CHECK(state NOT IN ('SIGNED','COMPLETED','ENDED') OR rule_id IS NOT NULL)
);
CREATE UNIQUE INDEX hall_listing_open ON public.hall_listing(project_id) WHERE state NOT IN ('ENDED','WITHDRAWN');
CREATE TABLE public.hall_event (
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 listing_id uuid NOT NULL REFERENCES public.hall_listing(listing_id) ON DELETE CASCADE,
 what text NOT NULL CHECK(what ~ '^[A-Z_]{2,30}$'), person text NOT NULL, staff boolean NOT NULL, note text NOT NULL DEFAULT '' CHECK(length(note)<=300),
 at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX hall_event_listing ON public.hall_event(listing_id,event_id);

-- Who may see what is behind the generated name. A deposit counts while the money is with us (hall_money).
CREATE TABLE public.hall_access (
 access_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 listing_id uuid NOT NULL REFERENCES public.hall_listing(listing_id) ON DELETE CASCADE,
 user_id uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL, person text NOT NULL,
 way text NOT NULL CHECK(way IN ('DEPOSIT','INVITE')),
 reference text NOT NULL UNIQUE CHECK(length(reference) BETWEEN 6 AND 20),  -- To be written on the bank transfer.
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(listing_id,user_id,way)
);
-- A code that one person can use: to see a listing, or to take over a role. Only its fingerprint is kept.
CREATE TABLE public.hall_code (
 code_sha256 text PRIMARY KEY CHECK(code_sha256 ~ '^[0-9a-f]{64}$'),
 listing_id uuid NOT NULL REFERENCES public.hall_listing(listing_id) ON DELETE CASCADE,
 role_key text, made_by text NOT NULL, expires_at timestamptz NOT NULL, used_at timestamptz
);
CREATE TABLE public.hall_quote (
 quote_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 listing_id uuid NOT NULL REFERENCES public.hall_listing(listing_id) ON DELETE CASCADE,
 user_id uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL, person text NOT NULL, team_name text NOT NULL DEFAULT '',
 amount_fen bigint NOT NULL CHECK(amount_fen BETWEEN 1 AND 100000000000000), days integer NOT NULL CHECK(days BETWEEN 1 AND 3650),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=1000),
 state text NOT NULL DEFAULT 'OPEN' CHECK(state IN ('OPEN','REPLACED','TAKEN_BACK','CHOSEN')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX hall_quote_one ON public.hall_quote(listing_id,user_id) WHERE state IN ('OPEN','CHOSEN');
CREATE UNIQUE INDEX hall_quote_chosen ON public.hall_quote(listing_id) WHERE state='CHOSEN';
-- Who holds a role of a listing. 运营机构 is always us and has no line here until its work is confirmed.
CREATE TABLE public.hall_holder (
 holder_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 listing_id uuid NOT NULL REFERENCES public.hall_listing(listing_id) ON DELETE CASCADE,
 role_key text NOT NULL CHECK(role_key ~ '^[A-Z][A-Z_]{1,20}$'),
 user_id uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL, person text NOT NULL,
 accepted_at timestamptz, done_at timestamptz, checked_at timestamptz, checked_by text NOT NULL DEFAULT '', removed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(checked_at IS NULL OR accepted_at IS NOT NULL AND done_at IS NOT NULL)
);
CREATE UNIQUE INDEX hall_holder_one ON public.hall_holder(listing_id,role_key) WHERE removed_at IS NULL;
-- Only ever added; a mistake is taken back by a line of the opposite amount. A deposit sent back has a minus, so that the sum of
-- both kinds is what we hold. A due share is what its holder is to get, a paid share what was sent.
CREATE TABLE public.hall_money (
 line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 listing_id uuid NOT NULL REFERENCES public.hall_listing(listing_id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('DEPOSIT_IN','DEPOSIT_BACK','BROKERAGE_IN','PLATFORM_FEE','SHARE_DUE','SHARE_PAID')),
 amount_fen bigint NOT NULL CHECK(amount_fen<>0), day date NOT NULL,
 user_id uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL, person text NOT NULL DEFAULT '', team_name text NOT NULL DEFAULT '',
 access_id uuid REFERENCES public.hall_access(access_id) ON DELETE CASCADE,
 -- of_role: whose ratio it is. role_key: who gets it; another one when nobody holds the first (兜底).
 of_role text, role_key text, holder_id uuid REFERENCES public.hall_holder(holder_id) ON DELETE CASCADE, due_on date,
 receipt_id uuid REFERENCES public.hall_money(line_id) ON DELETE CASCADE, -- The receipt that was split.
 reverses uuid UNIQUE REFERENCES public.hall_money(line_id) ON DELETE CASCADE,
 bank_ref text NOT NULL DEFAULT '' CHECK(length(bank_ref)<=80), note text NOT NULL DEFAULT '' CHECK(length(note)<=200),
 changed_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((kind IN ('DEPOSIT_IN','DEPOSIT_BACK'))=(access_id IS NOT NULL)), CHECK((kind IN ('SHARE_DUE','SHARE_PAID'))=(role_key IS NOT NULL)),
 CHECK((kind IN ('PLATFORM_FEE','SHARE_DUE'))=(receipt_id IS NOT NULL))
);
CREATE INDEX hall_money_listing ON public.hall_money(listing_id,created_at);
CREATE INDEX hall_money_access ON public.hall_money(access_id) WHERE access_id IS NOT NULL;
CREATE INDEX hall_money_receipt ON public.hall_money(receipt_id) WHERE receipt_id IS NOT NULL;
-- Files of a listing, with the rules of 工程记录 for size, room and days (000192). They count in the room of account_id.
CREATE TABLE public.hall_file (
 file_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 listing_id uuid NOT NULL REFERENCES public.hall_listing(listing_id) ON DELETE CASCADE,
 quote_id uuid REFERENCES public.hall_quote(quote_id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('REPORT','BILL','PHOTO','CONTRACT','OTHER','QUOTE')), CHECK((kind='QUOTE')=(quote_id IS NOT NULL)),
 released boolean NOT NULL DEFAULT false,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120), mime text NOT NULL CHECK(length(mime) BETWEEN 3 AND 100),
 bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 104857600), sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 place text NOT NULL CHECK(place='DISK' OR place ~ '^[a-z0-9-]{2,40}/[a-z0-9-]{3,63}$'),
 keep_until timestamptz, content_gone_at timestamptz,
 account_id uuid REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 uploaded_at timestamptz NOT NULL DEFAULT now(), void_at timestamptz
);
CREATE INDEX hall_file_listing ON public.hall_file(listing_id);
CREATE INDEX hall_file_content ON public.hall_file(place,sha256) WHERE content_gone_at IS NULL;
CREATE INDEX hall_file_due ON public.hall_file(keep_until) WHERE content_gone_at IS NULL AND keep_until IS NOT NULL;
CREATE INDEX hall_file_account ON public.hall_file(account_id) WHERE content_gone_at IS NULL;

DO $$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['hall_rule','hall_listing','hall_event','hall_access','hall_code','hall_quote','hall_holder','hall_money','hall_file'] LOOP
  EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',name);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,yhcpower_runtime',name);
  EXECUTE format('GRANT SELECT,INSERT ON public.%I TO yhcpower_runtime',name);
 END LOOP;
END $$;
ALTER SEQUENCE public.hall_listing_number OWNER TO yhcpower_app;
REVOKE ALL ON SEQUENCE public.hall_listing_number FROM PUBLIC;
GRANT USAGE ON SEQUENCE public.hall_listing_number TO yhcpower_runtime;
GRANT UPDATE(content,published_at,changed_at,changed_by) ON public.hall_rule TO yhcpower_runtime;
GRANT UPDATE(state,sought,brokerage_fen,first_bps,deposit_fen,quote_until,note,answer,checked,rule_id,signed_on,updated_at) ON public.hall_listing TO yhcpower_runtime;
GRANT UPDATE(used_at) ON public.hall_code TO yhcpower_runtime;
GRANT UPDATE(state) ON public.hall_quote TO yhcpower_runtime;
GRANT UPDATE(accepted_at,done_at,checked_at,checked_by,removed_at) ON public.hall_holder TO yhcpower_runtime;
GRANT UPDATE(released,void_at,content_gone_at,quote_id) ON public.hall_file TO yhcpower_runtime;

-- A published rule stays as it is.
CREATE FUNCTION public.hall_rule_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.published_at IS NOT NULL THEN RAISE EXCEPTION 'HALL_RULE_PUBLISHED'; END IF;
 RETURN NEW;
END $$;
ALTER FUNCTION public.hall_rule_kept() OWNER TO yhcpower_app;
CREATE TRIGGER hall_rule_kept BEFORE UPDATE ON public.hall_rule FOR EACH ROW EXECUTE FUNCTION public.hall_rule_kept();
-- The runtime role does not read accounts: it gets the name of one that was let into the hall, and of nobody else.
CREATE FUNCTION public.hall_person(account uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT u.display_name::text FROM public.product_user_account u JOIN public.project_hall_grant g USING(user_id)
 WHERE u.user_id=account AND (g.until IS NULL OR g.until>=(now() AT TIME ZONE 'Asia/Shanghai')::date)
$$;
-- Nothing real can be deleted, only the invented listings.
CREATE FUNCTION public.hall_sample_remove() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$ DELETE FROM public.hall_listing WHERE project_id IS NULL $$;
ALTER FUNCTION public.hall_person(uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.hall_sample_remove() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.hall_person(uuid),public.hall_sample_remove() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hall_person(uuid),public.hall_sample_remove() TO yhcpower_runtime;

-- The files of 工程记录 and of the hall lie in the same place and fill the same room.
CREATE VIEW public.kept_file AS
 SELECT place,sha256,bytes,content_gone_at FROM public.build_file UNION ALL SELECT place,sha256,bytes,content_gone_at FROM public.hall_file;
ALTER VIEW public.kept_file OWNER TO yhcpower_app;
REVOKE ALL ON public.kept_file FROM PUBLIC,yhcpower_runtime;
GRANT SELECT ON public.kept_file TO yhcpower_runtime;
CREATE OR REPLACE FUNCTION public.build_space_used(owner_id uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT (SELECT coalesce(sum(f.bytes),0)::bigint FROM public.build_file f JOIN public.build_step s USING(step_id) JOIN public.platform_project p USING(project_id)
  LEFT JOIN public.team t ON t.team_id=p.team_id WHERE f.content_gone_at IS NULL AND coalesce(t.owner_user_id,p.owner_user_id)=owner_id)
 +(SELECT coalesce(sum(bytes),0)::bigint FROM public.hall_file WHERE content_gone_at IS NULL AND account_id=owner_id)
$$;
CREATE OR REPLACE FUNCTION public.build_file_keep(payer uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH waiting AS (
  SELECT f.file_id,coalesce(t.owner_user_id,p.owner_user_id) AS account FROM public.build_file f JOIN public.build_step s USING(step_id)
  JOIN public.platform_project p USING(project_id) LEFT JOIN public.team t ON t.team_id=p.team_id
  WHERE f.keep_until IS NOT NULL AND f.content_gone_at IS NULL
  UNION ALL SELECT file_id,account_id FROM public.hall_file WHERE keep_until IS NOT NULL AND content_gone_at IS NULL
 ), kept AS (
  SELECT account FROM (SELECT DISTINCT account FROM waiting WHERE payer IS NULL OR account=payer) accounts
  WHERE public.build_space_terms(account)->>'keepDays' IS NULL
 ), hall AS (
  UPDATE public.hall_file f SET keep_until=NULL FROM waiting JOIN kept USING(account) WHERE f.file_id=waiting.file_id AND f.content_gone_at IS NULL
 ) UPDATE public.build_file f SET keep_until=NULL FROM waiting JOIN kept USING(account) WHERE f.file_id=waiting.file_id AND f.content_gone_at IS NULL
$$;
INSERT INTO public.schema_migration(version) VALUES('000195_project_hall_flow');
COMMIT;
