BEGIN;
-- Two kinds of messages. Work notices go to the administrators' WeCom group through its robot.
-- User messages go to registered users: always kept in the mini program, and pushed through the channel each user chose.

CREATE TABLE public.admin_notice_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 revision integer NOT NULL DEFAULT 1,
 -- The robot address works like a password. The API never returns it.
 webhook text NOT NULL DEFAULT '' CHECK(webhook='' OR webhook ~ '^https://qyapi\.weixin\.qq\.com/cgi-bin/webhook/send\?key=[A-Za-z0-9-]{16,80}$'),
 enabled boolean NOT NULL DEFAULT false,
 kinds text[] NOT NULL DEFAULT ARRAY['DAILY','PAYMENT','WITHDRAWAL','SYSTEM']
  CHECK(kinds <@ ARRAY['DAILY','PAYMENT','WITHDRAWAL','REGISTRATION','SYSTEM']),
 daily_time time NOT NULL DEFAULT '09:00',
 started_at timestamptz NOT NULL DEFAULT now(),
 collected_at timestamptz NOT NULL DEFAULT now(),
 system_problems text NOT NULL DEFAULT '',
 -- One server process at a time looks for new notices.
 runner text NOT NULL DEFAULT '', runner_until timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
 CHECK(NOT enabled OR webhook<>'')
);
INSERT INTO public.admin_notice_settings(singleton) VALUES(true);
CREATE TABLE public.admin_notice (
 notice_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 kind text NOT NULL CHECK(kind IN ('DAILY','PAYMENT','WITHDRAWAL','REGISTRATION','SYSTEM','TEST')),
 -- One summary a day, whichever server process gets there first.
 event_key text UNIQUE,
 content text NOT NULL CHECK(length(content) BETWEEN 1 AND 2000),
 state text NOT NULL DEFAULT 'WAITING' CHECK(state IN ('WAITING','SENDING','SENT','FAILED')),
 attempts integer NOT NULL DEFAULT 0, reason text,
 next_at timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_notice_due ON public.admin_notice(next_at) WHERE state IN ('WAITING','SENDING');
CREATE TABLE public.admin_notice_event (event_key text PRIMARY KEY, recorded_at timestamptz NOT NULL DEFAULT now());

-- Amounts and counts only; no person can be recognised in them.
CREATE FUNCTION public.admin_notice_events(since timestamptz)
RETURNS TABLE(kind text, event_key text, amount_fen bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT 'PAYMENT','payment:'||order_id,amount_fen::bigint FROM public.product_payment_order
  WHERE state='FULFILLED' AND channel<>'BALANCE' AND paid_at>since
 UNION ALL SELECT 'WITHDRAWAL','withdrawal:'||request_id,amount_fen::bigint FROM public.product_promotion_withdrawal
  WHERE state='SUBMITTED' AND created_at>since
 UNION ALL SELECT 'REGISTRATION','user:'||user_id,0::bigint FROM public.product_user_account WHERE created_at>since
$$;

-- The mini program is the default channel. Members who never touched the old trial switches get the default too.
ALTER TABLE public.product_mini_member DROP CONSTRAINT product_mini_member_check;
UPDATE public.product_mini_member SET channels='{"account":"mini","project":"mini","article":"mini","alarm":"mini","reply":"off"}'::jsonb
 || CASE WHEN channels @> '{"alarm":"off","article":"off","reply":"off"}' THEN '{}'::jsonb ELSE channels END;
ALTER TABLE public.product_mini_member
 ALTER COLUMN channels SET DEFAULT '{"account":"mini","project":"mini","article":"mini","alarm":"mini","reply":"off"}'::jsonb,
 ADD CONSTRAINT product_mini_member_check CHECK (jsonb_typeof(channels)='object'
  AND channels ?& ARRAY['account','project','article','alarm','reply']
  AND channels->>'account' IN ('off','mini','service') AND channels->>'project' IN ('off','mini','service')
  AND channels->>'article' IN ('off','mini','service') AND channels->>'alarm' IN ('off','mini','service')
  AND channels->>'reply' IN ('off','mini','service')
  AND (service_id IS NOT NULL OR NOT jsonb_path_exists(channels,'$.* ? (@ == "service")')));

CREATE TABLE public.user_message_topic (
 topic text PRIMARY KEY CHECK(topic IN ('account','project','article','alarm')),
 enabled boolean NOT NULL DEFAULT true,
 since timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.user_message_topic(topic) VALUES('account'),('project'),('article'),('alarm');
CREATE TABLE public.user_message_template (
 channel text NOT NULL CHECK(channel IN ('mini','service')),
 topic text NOT NULL REFERENCES public.user_message_topic(topic),
 template_id text NOT NULL CHECK(template_id ~ '^[A-Za-z0-9_-]{6,128}$'),
 title text NOT NULL,
 fields jsonb NOT NULL CHECK(jsonb_typeof(fields)='object'),
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
 PRIMARY KEY(channel,topic)
);
-- WeChat allows one mini-program notification for each time the user agreed.
CREATE TABLE public.user_message_consent (
 user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
 template_id text NOT NULL, remaining integer NOT NULL CHECK(remaining BETWEEN 0 AND 100),
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,template_id)
);
CREATE TABLE public.user_message (
 message_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
 topic text NOT NULL REFERENCES public.user_message_topic(topic),
 event_key text NOT NULL CHECK(length(event_key) BETWEEN 1 AND 160),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 40), detail text NOT NULL DEFAULT '' CHECK(length(detail)<=300),
 amount_fen bigint, article_id text CHECK(article_id ~ '^[a-zA-Z0-9_-]{1,100}$'),
 -- INBOX: kept in the mini program only, and why.
 state text NOT NULL DEFAULT 'WAITING' CHECK(state IN ('WAITING','SENDING','SENT','INBOX','UNKNOWN','FAILED')),
 channel text CHECK(channel IN ('mini','service')), template_id text, reason text,
 attempts integer NOT NULL DEFAULT 0, next_at timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(user_id,topic,event_key)
);
CREATE INDEX user_message_due ON public.user_message(next_at) WHERE state IN ('WAITING','SENDING');
CREATE INDEX user_message_inbox ON public.user_message(user_id,message_id DESC);
CREATE TABLE public.user_message_project (
 version_id uuid PRIMARY KEY REFERENCES public.cloud_temporary_version(version_id) ON DELETE CASCADE,
 message_id bigint NOT NULL REFERENCES public.user_message(message_id)
);

-- What happened since the last look: money that arrived, plans that opened, temporary projects about to end.
CREATE FUNCTION public.user_message_collect() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE added integer; total integer; due record; sent bigint;
BEGIN
 -- A reply that never came. Sending again could reach the user twice.
 UPDATE public.user_message SET state='UNKNOWN',reason='NO_ANSWER',updated_at=now()
  WHERE state='SENDING' AND updated_at<now()-interval '10 minutes';
 UPDATE public.user_message SET state='INBOX',reason='TOO_OLD',updated_at=now() WHERE state='WAITING' AND created_at<now()-interval '1 day';
 INSERT INTO public.user_message(user_id,topic,event_key,title,detail,amount_fen)
 SELECT o.user_id,'account','payment:'||o.order_id,
  CASE o.kind WHEN 'CASH_TOPUP' THEN '充值已到账' WHEN 'POINTS' THEN '源力点已到账' ELSE '套餐已开通' END,
  CASE o.kind WHEN 'CASH_TOPUP' THEN '已存入账户余额' WHEN 'POINTS' THEN o.points||' 源力点已存入账户'
   WHEN 'TEAM' THEN '团队 OEM 版已开通' WHEN 'PERSONAL_MONTHLY' THEN '个人 OEM 版（按月）已开通' ELSE '个人 OEM 版已开通' END,
  o.amount_fen
 FROM public.product_payment_order o JOIN public.product_mini_member USING(user_id)
 JOIN public.user_message_topic t ON t.topic='account'
 WHERE o.state='FULFILLED' AND o.paid_at>greatest(t.since,now()-interval '3 days')
 ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS total=ROW_COUNT;
 FOR due IN
  SELECT p.owner_user_id AS user_id,array_agg(v.version_id) AS versions,min(v.expires_at) AS first_end
  FROM public.cloud_project p
  JOIN LATERAL(SELECT x.cloud_project_version_id FROM public.cloud_project_version x WHERE x.cloud_project_id=p.cloud_project_id ORDER BY x.version DESC LIMIT 1) latest ON true
  JOIN public.cloud_temporary_version v ON v.version_id=latest.cloud_project_version_id
  JOIN public.product_mini_member m ON m.user_id=p.owner_user_id
  CROSS JOIN public.cloud_temporary_message_settings s
  WHERE v.status='ACTIVE' AND v.expires_at>now() AND v.expires_at<=now()+make_interval(days=>s.days_before)
   AND NOT EXISTS(SELECT 1 FROM public.user_message_project d WHERE d.version_id=v.version_id)
  GROUP BY 1
 LOOP
  INSERT INTO public.user_message(user_id,topic,event_key,title,detail)
  VALUES(due.user_id,'project','expiry:'||due.versions[1],'云端临时项目即将到期',
   cardinality(due.versions)||' 个项目 '||to_char(due.first_end AT TIME ZONE 'Asia/Shanghai','FMMM"月"FMDD"日"')||'到期')
  ON CONFLICT DO NOTHING RETURNING message_id INTO sent;
  IF sent IS NOT NULL THEN
   INSERT INTO public.user_message_project SELECT v,sent FROM unnest(due.versions) v ON CONFLICT DO NOTHING;
   total:=total+1;
  END IF;
 END LOOP;
 RETURN total;
END $$;

-- The next message to push, with its receiver. Messages nobody can or wants to receive stay in the mini program.
CREATE FUNCTION public.user_message_claim() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE m record; way text; model public.user_message_template%ROWTYPE; why text;
BEGIN
 LOOP
  SELECT q.*,w.open_id,w.service_id,w.channels,t.enabled INTO m FROM public.user_message q
   JOIN public.product_mini_member w USING(user_id) JOIN public.user_message_topic t USING(topic)
   WHERE q.state='WAITING' AND q.next_at<=now() ORDER BY q.message_id LIMIT 1 FOR UPDATE OF q SKIP LOCKED;
  IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
  way:=m.channels->>m.topic; why:=NULL;
  SELECT * INTO model FROM public.user_message_template WHERE channel=way AND topic=m.topic;
  IF NOT m.enabled THEN why:='TOPIC_OFF';
  ELSIF way='off' THEN why:='USER_OFF';
  ELSIF model.template_id IS NULL THEN why:='NO_TEMPLATE';
  ELSIF way='mini' THEN
   UPDATE public.user_message_consent SET remaining=remaining-1,updated_at=now()
    WHERE user_id=m.user_id AND template_id=model.template_id AND remaining>0;
   IF NOT FOUND THEN why:='NO_CONSENT'; END IF;
  END IF;
  IF why IS NOT NULL THEN
   UPDATE public.user_message SET state='INBOX',channel=NULL,reason=why,updated_at=now() WHERE message_id=m.message_id;
   CONTINUE;
  END IF;
  UPDATE public.user_message SET state='SENDING',channel=way,template_id=model.template_id,reason=NULL,attempts=attempts+1,updated_at=now()
   WHERE message_id=m.message_id;
  RETURN jsonb_build_object('id',m.message_id,'channel',way,'to',CASE way WHEN 'mini' THEN m.open_id ELSE m.service_id END,
   'template',model.template_id,'fields',model.fields,'topic',m.topic,'title',m.title,'detail',m.detail,
   'amountFen',m.amount_fen,'article',m.article_id,'at',extract(epoch FROM m.created_at));
 END LOOP;
END $$;

CREATE FUNCTION public.user_message_finish(id bigint, outcome text, code text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE m public.user_message%ROWTYPE;
BEGIN
 SELECT * INTO m FROM public.user_message WHERE message_id=id AND state='SENDING' FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF outcome IN ('RETRY','FAILED') AND m.channel='mini' THEN  -- Nothing was sent, so the permission is still there.
  UPDATE public.user_message_consent SET remaining=least(remaining+1,100) WHERE user_id=m.user_id AND template_id=m.template_id;
 END IF;
 IF outcome='REFUSED' THEN  -- WeChat no longer has the user's permission.
  UPDATE public.user_message_consent SET remaining=0,updated_at=now() WHERE user_id=m.user_id AND template_id=m.template_id;
 ELSIF outcome='UNFOLLOWED' THEN
  UPDATE public.product_mini_member SET service_id=NULL,channels=(SELECT jsonb_object_agg(key,CASE value WHEN 'service' THEN 'mini' ELSE value END)
   FROM jsonb_each_text(channels)) WHERE user_id=m.user_id;
 END IF;
 UPDATE public.user_message SET updated_at=now(),
  reason=CASE outcome WHEN 'SENT' THEN NULL WHEN 'REFUSED' THEN 'NO_CONSENT' ELSE left(code,80) END,
  state=CASE outcome WHEN 'SENT' THEN 'SENT' WHEN 'REFUSED' THEN 'INBOX' WHEN 'UNFOLLOWED' THEN 'WAITING' WHEN 'UNKNOWN' THEN 'UNKNOWN'
   WHEN 'RETRY' THEN CASE WHEN m.attempts<4 THEN 'WAITING' ELSE 'FAILED' END ELSE 'FAILED' END,
  next_at=CASE outcome WHEN 'RETRY' THEN now()+interval '2 minutes'*power(3,m.attempts-1) ELSE now() END
  WHERE message_id=id;
END $$;

-- The signed-in user's own messages and choices. The caller has verified the mini-program identity.
CREATE FUNCTION public.user_message_member(operation text, body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE me public.product_mini_member%ROWTYPE; item text;
BEGIN
 SELECT w.* INTO me FROM public.product_mini_member w JOIN public.product_user_account u USING(user_id)
  WHERE w.open_id=body->>'openId' AND u.status='ACTIVE' FOR UPDATE OF w;
 IF NOT FOUND OR body->>'appId' IS DISTINCT FROM 'wx0000000000000001' THEN RAISE EXCEPTION 'ACCOUNT_SESSION_REQUIRED'; END IF;
 IF operation='channel' THEN
  IF NOT EXISTS(SELECT 1 FROM public.user_message_topic WHERE topic=body->>'topic')
   OR coalesce(body->>'via','') NOT IN ('off','mini','service')
   -- WeChat does not allow article news as service-account template messages.
   OR body->>'topic'='article' AND body->>'via'='service' THEN RAISE EXCEPTION 'WECHAT_LOGIN_INPUT'; END IF;
  IF body->>'via'='service' AND me.service_id IS NULL THEN RAISE EXCEPTION 'MINI_FOLLOW_REQUIRED'; END IF;
  UPDATE public.product_mini_member SET channels=jsonb_set(channels,ARRAY[body->>'topic'],body->'via')
   WHERE user_id=me.user_id RETURNING * INTO me;
 ELSIF operation='consent' THEN
  FOR item IN SELECT DISTINCT jsonb_array_elements_text(body->'templates') LOOP
   INSERT INTO public.user_message_consent(user_id,template_id,remaining)
    SELECT me.user_id,item,1 WHERE EXISTS(SELECT 1 FROM public.user_message_template WHERE channel='mini' AND template_id=item)
    ON CONFLICT(user_id,template_id) DO UPDATE SET remaining=least(user_message_consent.remaining+1,100),updated_at=now();
  END LOOP;
 ELSIF operation='unbind' THEN
  UPDATE public.product_mini_member SET service_id=NULL,channels=(SELECT jsonb_object_agg(key,CASE value WHEN 'service' THEN 'mini' ELSE value END)
   FROM jsonb_each_text(channels)) WHERE user_id=me.user_id RETURNING * INTO me;
 ELSIF operation<>'read' THEN RAISE EXCEPTION 'WECHAT_LOGIN_INPUT';
 END IF;
 RETURN jsonb_build_object('channels',me.channels,'serviceBound',me.service_id IS NOT NULL,
  'topics',(SELECT jsonb_object_agg(t.topic,jsonb_build_object('enabled',t.enabled,'template',mt.template_id,
     'allowed',coalesce(c.remaining,0),'service',st.template_id IS NOT NULL AND t.topic<>'article'))
   FROM public.user_message_topic t
   LEFT JOIN public.user_message_template mt ON mt.topic=t.topic AND mt.channel='mini'
   LEFT JOIN public.user_message_template st ON st.topic=t.topic AND st.channel='service'
   LEFT JOIN public.user_message_consent c ON c.user_id=me.user_id AND c.template_id=mt.template_id),
  'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('kind',r.topic,'title',r.title,'detail',r.detail,'article',r.article_id,
     'at',floor(extract(epoch FROM r.created_at))::bigint) ORDER BY r.message_id DESC)
   FROM (SELECT * FROM public.user_message WHERE user_id=me.user_id ORDER BY message_id DESC LIMIT 50) r),'[]'::jsonb));
END $$;

-- One article or platform notice for every registered user. The key keeps a repeated click from sending it twice.
CREATE FUNCTION public.user_message_broadcast(message_key text, message_title text, message_detail text, article text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE total integer;
BEGIN
 INSERT INTO public.user_message(user_id,topic,event_key,title,detail,article_id)
 SELECT w.user_id,'article','notice:'||message_key,message_title,message_detail,article
 FROM public.product_mini_member w JOIN public.product_user_account u USING(user_id) WHERE u.status='ACTIVE' ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS total=ROW_COUNT;
 RETURN total;
END $$;

-- For the admin page: how many people use each channel, and the latest messages.
CREATE FUNCTION public.user_message_report(before_id bigint, page_size integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT jsonb_build_object(
  'users',(SELECT count(*) FROM public.product_mini_member),
  'channels',(SELECT coalesce(jsonb_object_agg(topic,ways),'{}') FROM (
    SELECT topic,jsonb_object_agg(way,n) AS ways FROM (
     SELECT t.topic,w.channels->>t.topic AS way,count(*) AS n FROM public.product_mini_member w CROSS JOIN public.user_message_topic t GROUP BY 1,2) c
    GROUP BY topic) x),
  'allowed',(SELECT coalesce(jsonb_object_agg(topic,n),'{}') FROM (SELECT t.topic,count(*) AS n FROM public.user_message_template t
    JOIN public.user_message_consent c USING(template_id) WHERE t.channel='mini' AND c.remaining>0 GROUP BY 1) y),
  'records',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.message_id,'at',r.created_at,'user',r.display_name,'topic',r.topic,'title',r.title,
     'detail',r.detail,'state',r.state,'channel',r.channel,'reason',r.reason) ORDER BY r.message_id DESC),'[]')
   FROM (SELECT q.*,u.display_name FROM public.user_message q JOIN public.product_user_account u USING(user_id)
    WHERE before_id IS NULL OR q.message_id<before_id ORDER BY q.message_id DESC LIMIT least(page_size,100)) r))
$$;

DO $$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['admin_notice_settings','admin_notice','admin_notice_event','user_message_topic','user_message_template',
   'user_message_consent','user_message','user_message_project'] LOOP
  EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',name);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,yhcpower_runtime',name);
 END LOOP;
 FOREACH name IN ARRAY ARRAY['admin_notice_events(timestamptz)','user_message_collect()','user_message_claim()','user_message_finish(bigint,text,text)',
   'user_message_member(text,jsonb)','user_message_broadcast(text,text,text,text)','user_message_report(bigint,integer)'] LOOP
  EXECUTE 'ALTER FUNCTION public.'||name||' OWNER TO yhcpower_app';
  EXECUTE 'REVOKE ALL ON FUNCTION public.'||name||' FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.'||name||' TO yhcpower_runtime';
 END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE ON public.admin_notice TO yhcpower_runtime;
GRANT SELECT,INSERT ON public.admin_notice_event TO yhcpower_runtime;
GRANT SELECT,UPDATE ON public.admin_notice_settings,public.user_message_topic TO yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.user_message_template TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000148_messages');
COMMIT;
