BEGIN;
-- Identity owner: minimum real account for the approved private-product consumer.
CREATE TABLE public.product_user_account (
  user_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  login_name text UNIQUE NOT NULL CHECK(login_name ~ '^[a-z0-9_.-]{3,80}$'),
  display_name text NOT NULL CHECK(length(display_name) BETWEEN 1 AND 120),
  password_hash text,
  status text NOT NULL CHECK(status IN ('PENDING_ACTIVATION','ACTIVE')),
  activation_hash text UNIQUE,
  activation_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK((status='PENDING_ACTIVATION' AND password_hash IS NULL AND activation_hash IS NOT NULL AND activation_expires_at IS NOT NULL)
     OR (status='ACTIVE' AND password_hash IS NOT NULL AND activation_hash IS NULL AND activation_expires_at IS NULL))
);
CREATE TABLE public.product_user_session (
  token_hash text PRIMARY KEY CHECK(token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
  expires_at timestamptz NOT NULL
);
CREATE INDEX product_user_session_owner_idx ON public.product_user_session(user_id,expires_at);
ALTER TABLE public.product_user_account OWNER TO yhcpower_app;
ALTER TABLE public.product_user_session OWNER TO yhcpower_app;
REVOKE ALL ON public.product_user_account,public.product_user_session FROM PUBLIC,yhcpower_runtime;

CREATE FUNCTION public.product_account_action(action text,body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.product_user_account%ROWTYPE; expiry timestamptz;
BEGIN
  IF jsonb_typeof(body) IS DISTINCT FROM 'object' OR action NOT IN ('provision','activate','credentials','login','session','logout') THEN RAISE EXCEPTION 'ACCOUNT_INPUT_INVALID'; END IF;
  IF action='provision' THEN
    IF COALESCE(body->>'loginName','') !~ '^[a-z0-9_.-]{3,80}$' OR COALESCE(body->>'activationHash','') !~ '^[0-9a-f]{64}$'
      OR length(COALESCE(body->>'displayName','')) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'ACCOUNT_INPUT_INVALID'; END IF;
    IF EXISTS(SELECT 1 FROM public.product_user_account WHERE login_name=body->>'loginName') THEN RAISE EXCEPTION 'ACCOUNT_NAME_EXISTS'; END IF;
    INSERT INTO public.product_user_account(login_name,display_name,status,activation_hash,activation_expires_at)
      VALUES(body->>'loginName',body->>'displayName','PENDING_ACTIVATION',body->>'activationHash',now()+interval '24 hours') RETURNING * INTO a;
  ELSIF action='activate' THEN
    IF COALESCE(body->>'passwordHash','') !~ '^scrypt:16384:8:1:[0-9a-f]{32}:[0-9a-f]{128}$' THEN RAISE EXCEPTION 'ACCOUNT_INPUT_INVALID'; END IF;
    SELECT * INTO a FROM public.product_user_account WHERE login_name=body->>'loginName' FOR UPDATE;
    IF a.user_id IS NULL OR a.status<>'PENDING_ACTIVATION' OR a.activation_expires_at<=now()
      OR a.activation_hash IS DISTINCT FROM body->>'activationHash' THEN RAISE EXCEPTION 'ACCOUNT_CREDENTIAL_INVALID'; END IF;
    UPDATE public.product_user_account SET status='ACTIVE',password_hash=body->>'passwordHash',activation_hash=NULL,activation_expires_at=NULL WHERE user_id=a.user_id RETURNING * INTO a;
  ELSIF action='credentials' THEN
    SELECT * INTO a FROM public.product_user_account WHERE login_name=body->>'loginName';
    IF a.user_id IS NULL THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('userId',a.user_id,'status',a.status,'passwordHash',a.password_hash);
  ELSIF action='login' THEN
    IF COALESCE(body->>'tokenHash','') !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'ACCOUNT_INPUT_INVALID'; END IF;
    SELECT * INTO a FROM public.product_user_account WHERE user_id=(body->>'userId')::uuid FOR UPDATE;
    IF a.user_id IS NULL OR a.status<>'ACTIVE' OR a.password_hash IS DISTINCT FROM body->>'passwordHash' THEN RAISE EXCEPTION 'ACCOUNT_CREDENTIAL_INVALID'; END IF;
    DELETE FROM public.product_user_session WHERE user_id=a.user_id AND expires_at<=now();
    IF (SELECT count(*) FROM public.product_user_session WHERE user_id=a.user_id)>=32 THEN RAISE EXCEPTION 'ACCOUNT_SESSION_REQUIRED'; END IF;
    expiry:=now()+interval '8 hours';
    INSERT INTO public.product_user_session VALUES(body->>'tokenHash',a.user_id,expiry);
  ELSIF action='session' THEN
    SELECT u.*,s.expires_at INTO a.user_id,a.login_name,a.display_name,a.password_hash,a.status,a.activation_hash,a.activation_expires_at,a.created_at,expiry
      FROM public.product_user_session s JOIN public.product_user_account u USING(user_id)
      WHERE s.token_hash=body->>'tokenHash' AND s.expires_at>now() AND u.status='ACTIVE';
    IF a.user_id IS NULL THEN RETURN NULL; END IF;
  ELSE
    DELETE FROM public.product_user_session WHERE token_hash=body->>'tokenHash'; RETURN NULL;
  END IF;
  RETURN jsonb_build_object('userId',a.user_id,'loginName',a.login_name,'displayName',a.display_name,'expiresAt',expiry);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'ACCOUNT_NAME_EXISTS';
END $$;
ALTER FUNCTION public.product_account_action(text,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_account_action(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_account_action(text,jsonb) TO yhcpower_runtime;

-- Product owner private storage. Tombstones contain only sync identity/revision, never product bodies.
CREATE TABLE public.product_private_state (
  owner_user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
  product_id uuid NOT NULL,
  revision bigint NOT NULL CHECK(revision>0),
  sync_revision bigint NOT NULL CHECK(sync_revision>0),
  draft jsonb,
  origin jsonb,
  deleted boolean NOT NULL,
  PRIMARY KEY(owner_user_id,product_id),
  UNIQUE(owner_user_id,sync_revision),
  CHECK((deleted AND draft IS NULL AND origin IS NULL) OR (NOT deleted AND jsonb_typeof(draft)='object'))
);
CREATE TABLE public.product_private_clock (
  owner_user_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id),
  revision bigint NOT NULL CHECK(revision>=0)
);
ALTER TABLE public.product_private_state OWNER TO yhcpower_app;
ALTER TABLE public.product_private_clock OWNER TO yhcpower_app;
REVOKE ALL ON public.product_private_state,public.product_private_clock FROM PUBLIC,yhcpower_runtime;

CREATE FUNCTION public.product_private_action(action text,owner uuid,identity uuid,body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.product_private_state%ROWTYPE; n bigint; expected bigint; rows jsonb; probe jsonb; page_limit integer; next_revision bigint; has_more boolean;
BEGIN
  IF owner IS NULL OR NOT EXISTS(SELECT 1 FROM public.product_user_account WHERE user_id=owner AND status='ACTIVE') THEN RAISE EXCEPTION 'PRODUCT_PRIVATE_NOT_FOUND'; END IF;
  IF action='get' THEN
    SELECT * INTO r FROM public.product_private_state WHERE owner_user_id=owner AND product_id=identity AND (NOT deleted OR COALESCE((body->>'includeDeleted')::boolean,false));
    IF r.product_id IS NULL THEN RAISE EXCEPTION 'PRODUCT_PRIVATE_NOT_FOUND'; END IF;
  ELSIF action='changes' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('private-product:'||owner::text,0));
    n:=COALESCE((SELECT revision FROM public.product_private_clock WHERE owner_user_id=owner),0);
    IF (body->>'afterRevision')::bigint<0 OR (body->>'afterRevision')::bigint>n THEN RAISE EXCEPTION 'PRODUCT_PRIVATE_REVISION_CONFLICT'; END IF;
    page_limit:=COALESCE((body->>'limit')::integer,50);
    IF page_limit<1 OR page_limit>200 THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('ownerUserId',owner,'productId',product_id,'revision',revision,'syncRevision',sync_revision,'draft',draft,'origin',origin,'deleted',deleted) ORDER BY sync_revision),'[]'::jsonb)
      INTO rows FROM (SELECT * FROM public.product_private_state WHERE owner_user_id=owner AND sync_revision>(body->>'afterRevision')::bigint ORDER BY sync_revision LIMIT page_limit) page;
    next_revision:=COALESCE((rows->-1->>'syncRevision')::bigint,n);
    has_more:=EXISTS(SELECT 1 FROM public.product_private_state WHERE owner_user_id=owner AND sync_revision>next_revision);
    IF NOT has_more THEN next_revision:=n; END IF;
    RETURN jsonb_build_object('revision',n,'items',rows,'nextRevision',next_revision,'hasMore',has_more);
  ELSIF action IN ('save','delete') THEN
    IF identity IS NULL OR jsonb_typeof(body) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('private-product:'||owner::text,0));
    SELECT * INTO r FROM public.product_private_state WHERE owner_user_id=owner AND product_id=identity FOR UPDATE;
    expected:=(body->>'expectedRevision')::bigint;
    IF (r.product_id IS NULL AND expected IS NOT NULL) OR (r.product_id IS NOT NULL AND r.revision IS DISTINCT FROM expected) THEN RAISE EXCEPTION 'PRODUCT_PRIVATE_REVISION_CONFLICT'; END IF;
    IF action='delete' AND (r.product_id IS NULL OR r.deleted) THEN RAISE EXCEPTION 'PRODUCT_PRIVATE_NOT_FOUND'; END IF;
    IF action='save' THEN
      probe:=jsonb_build_object('productId',identity,'revision',1,'status','DRAFT','draft',body->'draft','configurationVersion','private','priceVersion','private','ownership','PLATFORM','ownerUserId',NULL,'updatedBy',owner);
      IF NOT public.product_catalog_valid_record(probe) THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
    END IF;
    INSERT INTO public.product_private_clock VALUES(owner,1) ON CONFLICT(owner_user_id) DO UPDATE SET revision=product_private_clock.revision+1 RETURNING revision INTO n;
    INSERT INTO public.product_private_state VALUES(owner,identity,COALESCE(r.revision,0)+1,n,
      CASE WHEN action='save' THEN body->'draft' END,CASE WHEN action='save' THEN body->'origin' END,action='delete')
      ON CONFLICT(owner_user_id,product_id) DO UPDATE SET revision=EXCLUDED.revision,sync_revision=EXCLUDED.sync_revision,draft=EXCLUDED.draft,origin=EXCLUDED.origin,deleted=EXCLUDED.deleted RETURNING * INTO r;
  ELSE RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  RETURN jsonb_build_object('ownerUserId',owner,'productId',r.product_id,'revision',r.revision,'syncRevision',r.sync_revision,'draft',r.draft,'origin',r.origin,'deleted',r.deleted);
END $$;
ALTER FUNCTION public.product_private_action(text,uuid,uuid,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_private_action(text,uuid,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_private_action(text,uuid,uuid,jsonb) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000059_product_accounts');
COMMIT;
