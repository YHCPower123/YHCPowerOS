BEGIN;
CREATE SCHEMA wechat_acceptance AUTHORIZATION yhcpower_app;
REVOKE ALL ON SCHEMA wechat_acceptance FROM PUBLIC;
GRANT USAGE ON SCHEMA wechat_acceptance TO yhcpower_runtime;

CREATE TABLE wechat_acceptance.subject (
  user_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id),
  wechat_identity text UNIQUE,
  phone text UNIQUE,
  team_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  last_login timestamptz
);
CREATE TABLE wechat_acceptance.challenge (
  id text PRIMARY KEY,
  proof text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes',
  identity text,
  pending_phone text,
  sms_hash text,
  sms_expires_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  fixture_user uuid REFERENCES wechat_acceptance.subject(user_id),
  user_id uuid REFERENCES wechat_acceptance.subject(user_id),
  consumed boolean NOT NULL DEFAULT false
);
CREATE TABLE wechat_acceptance.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES wechat_acceptance.subject(user_id),
  sku text NOT NULL CHECK(sku IN ('PERSONAL','TEAM','POINTS','TEAM_POINTS')),
  team_id uuid,
  amount_fen int NOT NULL CHECK(amount_fen>0),
  points int NOT NULL CHECK(points>=0),
  created_at timestamptz NOT NULL DEFAULT now(),
  transaction_id text UNIQUE,
  paid_at timestamptz
);
CREATE INDEX ON wechat_acceptance.orders(user_id, created_at DESC);
CREATE TABLE wechat_acceptance.grants (
  user_id uuid NOT NULL REFERENCES wechat_acceptance.subject(user_id),
  sku text NOT NULL CHECK(sku IN ('PERSONAL','TEAM')),
  team_id uuid,
  order_id uuid NOT NULL UNIQUE REFERENCES wechat_acceptance.orders(id),
  PRIMARY KEY(user_id,sku)
);
CREATE TABLE wechat_acceptance.points (
  order_id uuid PRIMARY KEY REFERENCES wechat_acceptance.orders(id),
  user_id uuid NOT NULL REFERENCES wechat_acceptance.subject(user_id),
  team_id uuid,
  delta int NOT NULL CHECK(delta>0)
);
ALTER TABLE wechat_acceptance.subject OWNER TO yhcpower_app;
ALTER TABLE wechat_acceptance.challenge OWNER TO yhcpower_app;
ALTER TABLE wechat_acceptance.orders OWNER TO yhcpower_app;
ALTER TABLE wechat_acceptance.grants OWNER TO yhcpower_app;
ALTER TABLE wechat_acceptance.points OWNER TO yhcpower_app;

-- BEGIN additive registration referrals
ALTER TABLE wechat_acceptance.subject ADD COLUMN invite_code text NOT NULL
  DEFAULT replace(gen_random_uuid()::text,'-','') UNIQUE;
CREATE TABLE wechat_acceptance.referral (
  referred_user_id uuid PRIMARY KEY REFERENCES wechat_acceptance.subject(user_id),
  referrer_id uuid NOT NULL REFERENCES wechat_acceptance.subject(user_id),
  reward_points int NOT NULL CHECK(reward_points BETWEEN 0 AND 1000000),
  registered_at timestamptz NOT NULL DEFAULT now(),
  CHECK(referrer_id<>referred_user_id)
);
CREATE INDEX ON wechat_acceptance.referral(referrer_id);
ALTER TABLE wechat_acceptance.referral OWNER TO yhcpower_app;
CREATE TABLE wechat_acceptance.referral_policy (
  singleton boolean PRIMARY KEY CHECK(singleton),
  points int CHECK(points BETWEEN 1 AND 1000000),
  updated_at timestamptz NOT NULL,
  updated_by uuid NOT NULL
);
ALTER TABLE wechat_acceptance.referral_policy OWNER TO yhcpower_app;
ALTER TABLE wechat_acceptance.points
  ADD COLUMN event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN referral_id uuid REFERENCES wechat_acceptance.referral(referred_user_id),
  DROP CONSTRAINT points_pkey,
  ALTER COLUMN order_id DROP NOT NULL,
  ADD PRIMARY KEY(event_id),
  ADD UNIQUE(order_id),
  ADD UNIQUE(referral_id),
  ADD CHECK(num_nonnulls(order_id,referral_id)=1),
  ADD CHECK(referral_id IS NULL OR team_id IS NULL);
-- END additive registration referrals

-- BEGIN additive invite attribution
CREATE TABLE wechat_acceptance.pending_referral (
  wechat_identity text PRIMARY KEY,
  referrer_id uuid NOT NULL REFERENCES wechat_acceptance.subject(user_id),
  new_user_id uuid UNIQUE REFERENCES wechat_acceptance.subject(user_id),
  CHECK(referrer_id<>new_user_id)
);
ALTER TABLE wechat_acceptance.pending_referral OWNER TO yhcpower_app;
-- END additive invite attribution

CREATE FUNCTION wechat_acceptance.order_view(o wechat_acceptance.orders) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('id',o.id,'sku',o.sku,'teamId',o.team_id,'amountFen',o.amount_fen,
  'points',o.points,'state',CASE WHEN o.paid_at IS NOT NULL THEN 'FULFILLED'
    WHEN o.created_at+interval '15 minutes'<=now() THEN 'CLOSED' ELSE 'WAITING' END,
  'createdAt',o.created_at,'paidAt',o.paid_at,'transactionId',o.transaction_id)
$$;
ALTER FUNCTION wechat_acceptance.order_view(wechat_acceptance.orders) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION wechat_acceptance.order_view(wechat_acceptance.orders) FROM PUBLIC;

CREATE FUNCTION wechat_acceptance.account_view(owner uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object(
   'userId',s.user_id,'displayName',a.display_name,'loginName',a.login_name,'teamId',s.team_id,
   'wechatBound',s.wechat_identity IS NOT NULL,'phone',left(s.phone,3)||'****'||right(s.phone,4),
   'lastLogin',s.last_login,
   'referrals',jsonb_build_object('code',s.invite_code,
     'registrations',(SELECT count(*) FROM wechat_acceptance.referral WHERE referrer_id=owner),
     'earnedPoints',(SELECT coalesce(sum(reward_points),0) FROM wechat_acceptance.referral WHERE referrer_id=owner)),
   'balances',jsonb_build_object('personal',coalesce(p.personal,0),'team',coalesce(p.team,0)),
   'ledger',coalesce((SELECT jsonb_agg(jsonb_build_object('orderId',l.order_id,'points',l.delta,
       'kind',CASE WHEN l.referral_id IS NULL THEN 'PAYMENT' ELSE 'REFERRAL' END,
       'eventId',l.event_id,'teamId',l.team_id,'paidAt',l.paid_at) ORDER BY l.paid_at DESC, l.event_id)
       FROM (SELECT x.*,coalesce(o.paid_at,r.registered_at) AS paid_at FROM wechat_acceptance.points x
       LEFT JOIN wechat_acceptance.orders o ON o.id=x.order_id
       LEFT JOIN wechat_acceptance.referral r ON r.referred_user_id=x.referral_id
       WHERE x.user_id=owner ORDER BY paid_at DESC, x.event_id LIMIT 50) l),'[]'::jsonb),
   'grants',coalesce((SELECT jsonb_agg(jsonb_build_object('sku',g.sku,'teamId',g.team_id,'orderId',g.order_id)
       ORDER BY g.sku) FROM wechat_acceptance.grants g WHERE g.user_id=owner),'[]'::jsonb),
   'orders',coalesce((SELECT jsonb_agg(wechat_acceptance.order_view(o) ORDER BY o.created_at DESC)
       FROM (SELECT * FROM wechat_acceptance.orders WHERE user_id=owner ORDER BY created_at DESC LIMIT 50) o),'[]'::jsonb))
 FROM wechat_acceptance.subject s JOIN public.product_user_account a USING(user_id)
 LEFT JOIN LATERAL (SELECT sum(delta) FILTER (WHERE team_id IS NULL) personal,
   sum(delta) FILTER (WHERE team_id=s.team_id) team FROM wechat_acceptance.points WHERE user_id=owner) p ON true
 WHERE s.user_id=owner AND a.status='ACTIVE'
$$;
ALTER FUNCTION wechat_acceptance.account_view(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION wechat_acceptance.account_view(uuid) FROM PUBLIC;

CREATE FUNCTION wechat_acceptance.action(kind text,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c wechat_acceptance.challenge%ROWTYPE; s wechat_acceptance.subject%ROWTYPE;
 o wechat_acceptance.orders%ROWTYPE; a public.product_user_account%ROWTYPE;
 owner uuid; existing uuid; expiry timestamptz; sku_code text; amount int; credit int; team uuid;
 referrer uuid; first_login boolean; invite_followed boolean; credited_user uuid;
BEGIN
 IF kind='referral-policy-save' THEN
   INSERT INTO wechat_acceptance.referral_policy(singleton,points,updated_at,updated_by)
   VALUES(true,(b->>'points')::int,now(),(b->>'actor')::uuid)
   ON CONFLICT(singleton) DO UPDATE SET points=excluded.points,updated_at=excluded.updated_at,updated_by=excluded.updated_by;
 END IF;
 IF kind IN ('referral-policy','referral-policy-save') THEN
   RETURN jsonb_build_object('points',(SELECT points FROM wechat_acceptance.referral_policy WHERE singleton));
 END IF;
 IF kind IN ('invite-status','invite-follow') THEN
   SELECT s2.user_id INTO referrer FROM wechat_acceptance.subject s2
   JOIN public.product_user_account a2 USING(user_id)
   WHERE s2.invite_code=b->>'inviteToken' AND s2.wechat_identity IS NOT NULL
     AND s2.last_login IS NOT NULL AND a2.status='ACTIVE';
   IF referrer IS NULL THEN RAISE EXCEPTION 'DEMO_REFERRAL_INVALID'; END IF;
   IF kind='invite-status' THEN RETURN jsonb_build_object('state','available'); END IF;
   IF coalesce(b->>'identity','') !~ '^(demo-|test-)[a-z0-9-]{12,96}$'
     THEN RAISE EXCEPTION 'DEMO_INPUT'; END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended('wechat-demo-identity:'||(b->>'identity'),0));
   IF EXISTS(SELECT 1 FROM wechat_acceptance.subject WHERE wechat_identity=b->>'identity') THEN
     RETURN jsonb_build_object('state','registered');
   END IF;
   INSERT INTO wechat_acceptance.pending_referral(wechat_identity,referrer_id)
     VALUES(b->>'identity',referrer) ON CONFLICT(wechat_identity) DO NOTHING;
   RETURN jsonb_build_object('state','followed');
 END IF;
 IF kind='start' THEN
   DELETE FROM wechat_acceptance.challenge WHERE expires_at<now()-interval '1 day';
   INSERT INTO wechat_acceptance.challenge(id,proof) VALUES(b->>'id',b->>'proof') RETURNING * INTO c;
   RETURN jsonb_build_object('expiresAt',c.expires_at);
 END IF;

 IF kind IN ('scan','sms','fixture','confirm','poll','cancel') THEN
   SELECT * INTO c FROM wechat_acceptance.challenge WHERE id=b->>'id' FOR UPDATE;
   IF c.id IS NULL OR (kind IN ('poll','cancel') AND c.proof IS DISTINCT FROM b->>'proof') THEN
     RAISE EXCEPTION 'DEMO_NOT_FOUND';
   END IF;
   IF c.consumed THEN RETURN jsonb_build_object('state','used'); END IF;
   IF c.expires_at<=now() THEN RETURN jsonb_build_object('state','expired'); END IF;
   IF kind='cancel' THEN
     UPDATE wechat_acceptance.challenge SET expires_at=now() WHERE id=c.id;
     RETURN jsonb_build_object('state','expired');
   END IF;
   IF kind='poll' THEN
     IF c.user_id IS NULL THEN RETURN jsonb_build_object('state',CASE WHEN c.identity IS NULL THEN 'waiting' ELSE 'scanned' END); END IF;
     SELECT * INTO a FROM public.product_user_account WHERE user_id=c.user_id AND status='ACTIVE' FOR UPDATE;
     IF a.user_id IS NULL THEN RAISE EXCEPTION 'DEMO_SESSION'; END IF;
     -- Issue the same product session consumed by the existing AccountService.
     expiry:=now()+CASE WHEN b->'remember'='true'::jsonb THEN interval '168 hours' ELSE interval '8 hours' END;
     DELETE FROM public.product_user_session WHERE user_id=a.user_id AND expires_at<=now();
     IF (SELECT count(*) FROM public.product_user_session WHERE user_id=a.user_id)>=32 THEN
       RAISE EXCEPTION 'DEMO_SESSION';
     END IF;
     INSERT INTO public.product_user_session VALUES(b->>'tokenHash',a.user_id,expiry);
     SELECT last_login IS NULL INTO first_login FROM wechat_acceptance.subject WHERE user_id=a.user_id;
     IF first_login THEN
       DELETE FROM wechat_acceptance.pending_referral WHERE new_user_id=a.user_id
         RETURNING referrer_id INTO referrer;
       IF referrer IS NOT NULL AND EXISTS(SELECT 1 FROM public.product_user_account
           WHERE user_id=referrer AND status='ACTIVE') THEN
         SELECT coalesce((SELECT points FROM wechat_acceptance.referral_policy WHERE singleton),0) INTO credit;
         INSERT INTO wechat_acceptance.referral(referred_user_id,referrer_id,reward_points)
           VALUES(a.user_id,referrer,credit) ON CONFLICT(referred_user_id) DO NOTHING
           RETURNING referred_user_id INTO credited_user;
         IF credited_user IS NOT NULL AND credit>0 THEN
           INSERT INTO wechat_acceptance.points(referral_id,user_id,delta) VALUES(credited_user,referrer,credit);
         END IF;
       END IF;
     END IF;
     UPDATE wechat_acceptance.subject SET last_login=now() WHERE user_id=a.user_id;
     UPDATE wechat_acceptance.challenge SET consumed=true, sms_hash=NULL WHERE id=c.id;
     RETURN jsonb_build_object('state','confirmed','expiresAtEpochSeconds',floor(extract(epoch from expiry))::bigint,
       'user',jsonb_build_object('userId',a.user_id,
       'loginName',a.login_name,'displayName',a.display_name,'expiresAt',expiry));
   END IF;
   IF c.user_id IS NOT NULL THEN RAISE EXCEPTION 'DEMO_CONFLICT'; END IF;
   IF kind='scan' AND c.identity IS NULL THEN
     UPDATE wechat_acceptance.challenge SET identity=b->>'identity' WHERE id=c.id;
     c.identity:=b->>'identity';
   END IF;
   IF c.identity IS NULL OR c.identity IS DISTINCT FROM b->>'identity' THEN RAISE EXCEPTION 'DEMO_NOT_FOUND'; END IF;
   IF kind='confirm' THEN
     PERFORM pg_advisory_xact_lock(hashtextextended('wechat-demo-identity:'||c.identity,0));
   END IF;
   SELECT user_id INTO existing FROM wechat_acceptance.subject WHERE wechat_identity=c.identity;
   SELECT EXISTS(SELECT 1 FROM wechat_acceptance.pending_referral
     WHERE wechat_identity=c.identity) INTO invite_followed;
   IF kind='scan' THEN
     RETURN jsonb_build_object('state','scanned','known',existing IS NOT NULL,'inviteFollowed',invite_followed);
   END IF;
   IF kind='sms' THEN
     IF existing IS NOT NULL THEN RAISE EXCEPTION 'DEMO_CONFLICT'; END IF;
     IF c.sms_expires_at>now()+interval '145 seconds' THEN RAISE EXCEPTION 'DEMO_THROTTLED'; END IF;
     UPDATE wechat_acceptance.challenge SET pending_phone=b->>'phone',sms_hash=b->>'smsHash',
       attempts=0,sms_expires_at=now()+interval '3 minutes' WHERE id=c.id;
     RETURN jsonb_build_object('state','sent');
   END IF;
   IF kind='fixture' THEN
     IF existing IS NOT NULL OR c.fixture_user IS NOT NULL THEN RAISE EXCEPTION 'DEMO_CONFLICT'; END IF;
     INSERT INTO public.product_user_account(login_name,display_name,status,password_hash)
       VALUES(b->>'loginName','合成旧账号','ACTIVE',b->>'passwordHash') RETURNING * INTO a;
     INSERT INTO wechat_acceptance.subject(user_id) VALUES(a.user_id);
     UPDATE wechat_acceptance.challenge SET fixture_user=a.user_id WHERE id=c.id;
     RETURN jsonb_build_object('userId',a.user_id);
   END IF;

   IF existing IS NULL THEN
     IF c.fixture_user IS NOT NULL THEN
       IF c.fixture_user IS DISTINCT FROM (b->>'oldOwner')::uuid THEN RAISE EXCEPTION 'DEMO_SESSION'; END IF;
       IF c.sms_hash IS NULL OR c.sms_expires_at<=now() OR c.attempts>=5 OR
         c.pending_phone IS DISTINCT FROM b->>'phone' OR c.sms_hash IS DISTINCT FROM b->>'smsHash' THEN
         UPDATE wechat_acceptance.challenge SET attempts=least(attempts+1,5) WHERE id=c.id;
         RETURN jsonb_build_object('state','invalidCode');
       END IF;
       UPDATE wechat_acceptance.subject SET wechat_identity=c.identity,phone=c.pending_phone
          WHERE user_id=c.fixture_user RETURNING user_id INTO existing;
       DELETE FROM wechat_acceptance.pending_referral WHERE wechat_identity=c.identity;
     ELSE
       IF b->>'oldOwner' IS NOT NULL THEN RAISE EXCEPTION 'DEMO_SESSION'; END IF;
       IF NOT invite_followed AND b->'followed' IS DISTINCT FROM 'true'::jsonb THEN
         RAISE EXCEPTION 'DEMO_FOLLOW_REQUIRED';
       END IF;
       INSERT INTO public.product_user_account(login_name,display_name,status,password_hash)
          VALUES(b->>'loginName',b->>'displayName','ACTIVE',b->>'passwordHash') RETURNING * INTO a;
       INSERT INTO wechat_acceptance.subject(user_id,wechat_identity)
          VALUES(a.user_id,c.identity) RETURNING user_id INTO existing;
       UPDATE wechat_acceptance.pending_referral SET new_user_id=existing WHERE wechat_identity=c.identity;
     END IF;
   END IF;
   UPDATE wechat_acceptance.challenge SET user_id=existing,sms_hash=NULL WHERE id=c.id;
   RETURN jsonb_build_object('state','confirmed');
 END IF;

 IF kind='admin' THEN
   RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(wechat_acceptance.account_view(u.user_id))
    FROM (SELECT user_id FROM wechat_acceptance.subject ORDER BY last_login DESC NULLS LAST,user_id LIMIT 30) u),'[]'::jsonb));
 END IF;
 owner:=(b->>'owner')::uuid;
 SELECT * INTO s FROM wechat_acceptance.subject WHERE user_id=owner AND wechat_identity IS NOT NULL FOR UPDATE;
 IF s.user_id IS NULL THEN RAISE EXCEPTION 'DEMO_SESSION'; END IF;
 IF kind='overview' THEN RETURN wechat_acceptance.account_view(owner); END IF;
 IF kind='order' THEN
   sku_code:=b->>'sku';
   amount:=CASE sku_code WHEN 'PERSONAL' THEN 98000 WHEN 'TEAM' THEN 398000
     WHEN 'POINTS' THEN 100 WHEN 'TEAM_POINTS' THEN 100 ELSE NULL END;
   IF amount IS NULL THEN RAISE EXCEPTION 'DEMO_INPUT'; END IF;
   credit:=CASE WHEN sku_code IN ('POINTS','TEAM_POINTS') THEN 100 ELSE 0 END;
   team:=CASE WHEN sku_code IN ('TEAM','TEAM_POINTS') THEN s.team_id ELSE NULL END;
   IF sku_code IN ('PERSONAL','TEAM') AND EXISTS(SELECT 1 FROM wechat_acceptance.grants WHERE user_id=owner AND sku=sku_code)
      OR sku_code='TEAM_POINTS' AND NOT EXISTS(SELECT 1 FROM wechat_acceptance.grants WHERE user_id=owner AND sku='TEAM')
      THEN RAISE EXCEPTION 'DEMO_CONFLICT'; END IF;
   SELECT * INTO o FROM wechat_acceptance.orders WHERE user_id=owner AND sku=sku_code
       AND paid_at IS NULL AND created_at+interval '15 minutes'>now() ORDER BY created_at DESC LIMIT 1;
   IF o.id IS NULL THEN
      INSERT INTO wechat_acceptance.orders(user_id,sku,team_id,amount_fen,points)
       VALUES(owner,sku_code,team,amount,credit) RETURNING * INTO o;
   END IF;
   RETURN wechat_acceptance.order_view(o);
 END IF;
 IF kind='settle' THEN
   SELECT * INTO o FROM wechat_acceptance.orders WHERE id=(b->>'orderId')::uuid AND user_id=owner FOR UPDATE;
   IF o.id IS NULL THEN RAISE EXCEPTION 'DEMO_NOT_FOUND'; END IF;
   IF (b->>'amountFen')::int IS DISTINCT FROM o.amount_fen THEN RAISE EXCEPTION 'DEMO_CONFLICT'; END IF;
   IF o.paid_at IS NOT NULL THEN
      IF o.transaction_id IS DISTINCT FROM b->>'transactionId' THEN RAISE EXCEPTION 'DEMO_CONFLICT'; END IF;
      RETURN jsonb_build_object('applied',false,'order',wechat_acceptance.order_view(o));
   END IF;
   IF o.created_at+interval '15 minutes'<=now() THEN RAISE EXCEPTION 'DEMO_CONFLICT'; END IF;
   UPDATE wechat_acceptance.orders SET paid_at=now(),transaction_id=b->>'transactionId'
    WHERE id=o.id RETURNING * INTO o;
   IF o.sku IN ('PERSONAL','TEAM') THEN
     INSERT INTO wechat_acceptance.grants VALUES(owner,o.sku,o.team_id,o.id);
   ELSE
     INSERT INTO wechat_acceptance.points(order_id,user_id,team_id,delta) VALUES(o.id,owner,o.team_id,o.points);
   END IF;
   RETURN jsonb_build_object('applied',true,'order',wechat_acceptance.order_view(o));
 END IF;
 RAISE EXCEPTION 'DEMO_INPUT';
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'DEMO_CONFLICT';
END $$;
ALTER FUNCTION wechat_acceptance.action(text,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION wechat_acceptance.action(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wechat_acceptance.action(text,jsonb) TO yhcpower_runtime;
COMMIT;
