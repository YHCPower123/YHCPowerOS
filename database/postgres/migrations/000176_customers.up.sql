BEGIN;
-- Customers: who the platform follows up, what was said, what may be sold, and whom the system suggests to contact.
-- Accounts, orders and payments stay as they are; this part only reads them, through the views below.

ALTER TABLE public.admin_staff DROP CONSTRAINT admin_staff_roles_check;
ALTER TABLE public.admin_staff ADD CONSTRAINT admin_staff_roles_check
 CHECK(cardinality(roles)>0 AND roles <@ ARRAY['DATA','RULES','PRODUCTS','CONTENT','OPERATIONS','CUSTOMERS']);

-- The last day an account was used. One row per account, written at most once a day.
CREATE TABLE public.product_account_last_used (
 user_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id) ON DELETE CASCADE,
 day date NOT NULL
);

CREATE TABLE public.customer (
 customer_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 -- Empty for somebody a colleague added by hand.
 user_id uuid UNIQUE REFERENCES public.product_user_account(user_id) ON DELETE SET NULL,
 name text NOT NULL DEFAULT '' CHECK(length(name)<=40),
 company text NOT NULL DEFAULT '' CHECK(length(company)<=80),
 region text NOT NULL DEFAULT '' CHECK(length(region)<=40),
 -- Left by the person in an enquiry, or entered by a colleague. Never the number verified at sign-up.
 phone text NOT NULL DEFAULT '' CHECK(phone='' OR phone ~ '^\+?[0-9]{5,20}$'),
 source text NOT NULL CHECK(source IN ('REGISTERED','PHONE','WECHAT','EXHIBITION','REFERRAL','OTHER')),
 owner_id uuid, owner_name text NOT NULL DEFAULT '',
 tags text[] NOT NULL DEFAULT '{}' CHECK(cardinality(tags)<=20),
 next_contact_on date,
 do_not_contact boolean NOT NULL DEFAULT false,
 merged_into uuid REFERENCES public.customer(customer_id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(merged_into IS NULL OR user_id IS NULL)
);
CREATE INDEX customer_recent ON public.customer(created_at DESC,customer_id) WHERE merged_into IS NULL;
CREATE INDEX customer_due ON public.customer(next_contact_on) WHERE next_contact_on IS NOT NULL AND merged_into IS NULL;

CREATE TABLE public.customer_note (
 note_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id uuid NOT NULL REFERENCES public.customer(customer_id) ON DELETE CASCADE,
 way text NOT NULL CHECK(way IN ('PHONE','WECHAT','VISIT','MESSAGE','OTHER','SYSTEM')),
 content text NOT NULL CHECK(length(content) BETWEEN 1 AND 1000),
 by_id uuid, by_name text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customer_note_recent ON public.customer_note(customer_id,note_id DESC);

CREATE TABLE public.customer_deal (
 deal_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 customer_id uuid NOT NULL REFERENCES public.customer(customer_id) ON DELETE CASCADE,
 wants text NOT NULL CHECK(wants IN ('OEM','TEAM_OEM','CUSTOM','ENERGY','COOPERATION','OTHER')),
 detail text NOT NULL DEFAULT '' CHECK(length(detail)<=500),
 amount_fen bigint CHECK(amount_fen BETWEEN 0 AND 100000000000),
 -- A step from the settings; WON and LOST are always there.
 stage text NOT NULL CHECK(stage ~ '^[A-Z][A-Z0-9_]{0,39}$'),
 lost_reason text NOT NULL DEFAULT '' CHECK(length(lost_reason)<=40),
 closed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((stage IN ('WON','LOST'))=(closed_at IS NOT NULL)), CHECK(stage='LOST' OR lost_reason='')
);
CREATE INDEX customer_deal_customer ON public.customer_deal(customer_id,created_at DESC);
CREATE INDEX customer_deal_recent ON public.customer_deal(updated_at DESC);

-- What users sent from the enquiry form, as they wrote it.
CREATE TABLE public.customer_enquiry (
 enquiry_id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES public.product_user_account(user_id) ON DELETE CASCADE,
 customer_id uuid NOT NULL REFERENCES public.customer(customer_id) ON DELETE CASCADE,
 name text NOT NULL, phone text NOT NULL, wants text NOT NULL, region text NOT NULL DEFAULT '', detail text NOT NULL DEFAULT '',
 client text NOT NULL CHECK(client IN ('desktop','web')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customer_enquiry_user ON public.customer_enquiry(user_id,created_at DESC);
CREATE INDEX customer_enquiry_recent ON public.customer_enquiry(created_at);

CREATE TABLE public.customer_reminder (
 reminder_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id uuid NOT NULL REFERENCES public.customer(customer_id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('ENQUIRY','UNPAID','EXPIRING','PROJECTS_FULL','INACTIVE')),
 -- One reminder for one occasion, also after it was dealt with.
 event_key text NOT NULL CHECK(length(event_key)<=100),
 detail text NOT NULL DEFAULT '' CHECK(length(detail)<=100),
 created_at timestamptz NOT NULL DEFAULT now(),
 done_at timestamptz,
 UNIQUE(customer_id,kind,event_key)
);
CREATE INDEX customer_reminder_open ON public.customer_reminder(customer_id) WHERE done_at IS NULL;

CREATE TABLE public.customer_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 revision integer NOT NULL DEFAULT 1,
 content jsonb NOT NULL,
 started_at timestamptz NOT NULL DEFAULT now(),
 collected_at timestamptz NOT NULL DEFAULT '-infinity',
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid
);
INSERT INTO public.customer_settings(content) VALUES('{
 "assignTo":null,
 "steps":[{"key":"NEW","title":"新咨询"},{"key":"CONTACTED","title":"已联系"},{"key":"QUOTED","title":"已报价"}],
 "tags":["重点客户","安装商","业主","经销商"],
 "lostReasons":["价格","功能不合适","选了别家","暂时不需要","联系不上"],
 "reminders":{"unpaid":true,"expiringDays":7,"projectsFull":true,"inactiveDays":30}
}'::jsonb);

-- What this part may see of an account. The number verified at sign-up is left out on purpose.
CREATE VIEW public.customer_account AS
SELECT a.user_id,a.display_name,a.login_name,a.status,a.created_at AS registered_at,
 coalesce(e.tier,'REGISTERED') AS tier,e.expires_at,u.day AS last_used
FROM public.product_user_account a
LEFT JOIN LATERAL (
 SELECT CASE WHEN bool_or(edition='TEAM') THEN 'TEAM_OEM' WHEN count(*)>0 THEN 'OEM' END AS tier,
  CASE WHEN bool_and(monthly_expires_at IS NOT NULL) THEN max(monthly_expires_at) END AS expires_at
 FROM public.product_oem_active_entitlement WHERE administrator_id=a.user_id
) e ON true
LEFT JOIN public.product_account_last_used u USING(user_id);
CREATE VIEW public.customer_order AS
SELECT user_id,order_id,kind,amount_fen,state,created_at,paid_at,expires_at FROM public.product_payment_order;

-- Counts and names beside one customer; not what the projects or enterprises contain.
CREATE FUNCTION public.customer_usage(target uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object(
  'projects',(SELECT count(*) FROM public.cloud_project_current WHERE owner_user_id=target AND available),
  'projectLimit',(public.cloud_project_terms(target)->>'limit')::integer,
  'companies',(SELECT count(*) FROM public.energy_workspace w,jsonb_array_elements(w.content->'companies') c
    WHERE w.user_id=target AND c->'hidden' IS DISTINCT FROM 'true'::jsonb),
  'operations',(SELECT count(*) FROM public.energy_workspace w,jsonb_array_elements(w.content->'companies') c
    WHERE w.user_id=target AND c->'hidden' IS DISTINCT FROM 'true'::jsonb AND c->>'mode'='operations'),
  'referredBy',(SELECT a.display_name FROM public.product_referral_binding b JOIN public.product_user_account a ON a.user_id=b.referrer_id
    WHERE b.referred_id=target),
  'referred',(SELECT count(*) FROM public.product_referral_binding WHERE referrer_id=target),
  'reachable',EXISTS(SELECT 1 FROM public.product_mini_member WHERE user_id=target))
$$;

-- Every registered user is a customer, except the people who work in the admin site.
CREATE FUNCTION public.customer_sync() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 INSERT INTO public.customer(user_id,source,created_at)
 SELECT a.user_id,'REGISTERED',a.created_at FROM public.product_user_account a
 WHERE NOT EXISTS(SELECT 1 FROM public.customer c WHERE c.user_id=a.user_id) ON CONFLICT DO NOTHING
$$;

-- Looks for occasions to contact somebody, and closes those that have settled themselves. At most every ten minutes.
CREATE FUNCTION public.customer_collect() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE rules jsonb; since timestamptz; today date:=(now() AT TIME ZONE 'Asia/Shanghai')::date; expiring integer; inactive integer;
BEGIN
 UPDATE public.customer_settings SET collected_at=now() WHERE collected_at<now()-interval '10 minutes'
  RETURNING content->'reminders',started_at INTO rules,since;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM public.customer_sync();
 expiring:=(rules->>'expiringDays')::integer; inactive:=(rules->>'inactiveDays')::integer;
 CREATE TEMP TABLE found_occasion(user_id uuid,kind text,event_key text,detail text) ON COMMIT DROP;
 IF (rules->>'unpaid')::boolean THEN
  INSERT INTO found_occasion SELECT DISTINCT ON(o.user_id,(o.created_at AT TIME ZONE 'Asia/Shanghai')::date)
   o.user_id,'UNPAID',(o.created_at AT TIME ZONE 'Asia/Shanghai')::date::text,o.kind||':'||o.amount_fen
  FROM public.product_payment_order o
  WHERE o.state<>'FULFILLED' AND o.expires_at<now() AND o.created_at>greatest(since,now()-interval '7 days')
   AND NOT EXISTS(SELECT 1 FROM public.product_payment_order p WHERE p.user_id=o.user_id AND p.state='FULFILLED' AND p.paid_at>o.created_at)
  ORDER BY o.user_id,(o.created_at AT TIME ZONE 'Asia/Shanghai')::date,o.amount_fen DESC;
 END IF;
 IF expiring IS NOT NULL THEN
  INSERT INTO found_occasion SELECT a.user_id,'EXPIRING',(a.expires_at AT TIME ZONE 'Asia/Shanghai')::date::text,(a.expires_at AT TIME ZONE 'Asia/Shanghai')::date::text
  FROM public.customer_account a WHERE a.expires_at<=now()+make_interval(days=>expiring);
 END IF;
 IF (rules->>'projectsFull')::boolean THEN
  INSERT INTO found_occasion SELECT owner_user_id,'PROJECTS_FULL','limit:'||bound,used||'/'||bound FROM (
   SELECT owner_user_id,count(*) AS used,(public.cloud_project_terms(owner_user_id)->>'limit')::integer AS bound
   FROM public.cloud_project_current WHERE available GROUP BY 1) counted WHERE bound>0 AND used>=bound*0.8;
 END IF;
 IF inactive IS NOT NULL THEN
  INSERT INTO found_occasion SELECT a.user_id,'INACTIVE',a.last_used::text,a.last_used::text
  FROM public.customer_account a WHERE a.tier<>'REGISTERED' AND a.last_used<=today-inactive;
 END IF;
 INSERT INTO public.customer_reminder(customer_id,kind,event_key,detail)
 SELECT c.customer_id,f.kind,f.event_key,f.detail FROM found_occasion f JOIN public.customer c USING(user_id)
 WHERE NOT c.do_not_contact AND NOT EXISTS(SELECT 1 FROM public.admin_staff s WHERE s.user_id=c.user_id AND s.active)
 ON CONFLICT DO NOTHING;
 UPDATE public.customer_reminder r SET done_at=now() FROM public.customer c JOIN public.customer_account a USING(user_id)
 WHERE r.done_at IS NULL AND c.customer_id=r.customer_id AND CASE r.kind
  WHEN 'UNPAID' THEN EXISTS(SELECT 1 FROM public.product_payment_order p WHERE p.user_id=c.user_id AND p.state='FULFILLED' AND p.paid_at>r.created_at)
  WHEN 'EXPIRING' THEN a.tier<>'REGISTERED' AND (a.expires_at IS NULL OR (a.expires_at AT TIME ZONE 'Asia/Shanghai')::date>r.event_key::date)
  WHEN 'INACTIVE' THEN a.last_used>r.event_key::date
  WHEN 'PROJECTS_FULL' THEN (rules->>'projectsFull')::boolean AND NOT EXISTS(SELECT 1 FROM found_occasion f WHERE f.user_id=c.user_id AND f.kind=r.kind)
  ELSE false END;
 DROP TABLE found_occasion;
 RETURN true;
END $$;

-- One message to one user. False when the user has never opened the mini program.
CREATE FUNCTION public.user_message_direct(target uuid,message_key text,message_title text,message_detail text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.product_mini_member WHERE user_id=target) THEN RETURN false; END IF;
 INSERT INTO public.user_message(user_id,topic,event_key,title,detail)
 VALUES(target,'article','direct:'||message_key,message_title,message_detail) ON CONFLICT DO NOTHING;
 RETURN true;
END $$;

-- A setting of its own, so that the previous program can still save the kinds it knows.
ALTER TABLE public.admin_notice_settings ADD COLUMN enquiries boolean NOT NULL DEFAULT true;
ALTER TABLE public.admin_notice DROP CONSTRAINT admin_notice_kind_check;
ALTER TABLE public.admin_notice ADD CONSTRAINT admin_notice_kind_check
 CHECK(kind IN ('DAILY','PAYMENT','WITHDRAWAL','REGISTRATION','SYSTEM','TEST','ENQUIRY'));

DO $$ DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['product_account_last_used','customer','customer_note','customer_deal','customer_enquiry','customer_reminder','customer_settings'] LOOP
  EXECUTE 'ALTER TABLE public.'||name||' OWNER TO yhcpower_app';
  EXECUTE 'REVOKE ALL ON public.'||name||' FROM PUBLIC,yhcpower_runtime';
  EXECUTE 'GRANT SELECT,INSERT,UPDATE ON public.'||name||' TO yhcpower_runtime';
 END LOOP;
 FOREACH name IN ARRAY ARRAY['customer_account','customer_order'] LOOP
  EXECUTE 'ALTER VIEW public.'||name||' OWNER TO yhcpower_app';
  EXECUTE 'REVOKE ALL ON public.'||name||' FROM PUBLIC,yhcpower_runtime';
  EXECUTE 'GRANT SELECT ON public.'||name||' TO yhcpower_runtime';
 END LOOP;
 FOREACH name IN ARRAY ARRAY['customer_usage(uuid)','customer_sync()','customer_collect()','user_message_direct(uuid,text,text,text)'] LOOP
  EXECUTE 'ALTER FUNCTION public.'||name||' OWNER TO yhcpower_app';
  EXECUTE 'REVOKE ALL ON FUNCTION public.'||name||' FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.'||name||' TO yhcpower_runtime';
 END LOOP;
END $$;
SELECT public.customer_sync();
INSERT INTO public.schema_migration(version) VALUES('000176_customers');
COMMIT;
