BEGIN;
-- Separate product-only scan records. An administrator or a service-account callback
-- cannot claim these. Only the server supplies the code-exchange result.
-- New launch. No import and no reads of old WeChat identities, memberships or subscriptions.
-- Only the one mini AppID checked by product_mini_entry may create these registrations.
CREATE TABLE public.product_mini_member(
    open_id text PRIMARY KEY CHECK(open_id ~ '^[a-zA-Z0-9_-]{1,128}$'),
    user_id uuid NOT NULL UNIQUE REFERENCES public.product_user_account(user_id),
    registered_at timestamptz NOT NULL DEFAULT now(),
    replies_since timestamptz, articles_since timestamptz,
    service_id text UNIQUE CHECK(service_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    channels jsonb NOT NULL DEFAULT '{"alarm":"off","article":"off","reply":"off"}'::jsonb
      CHECK (jsonb_typeof(channels)='object' AND channels ?& ARRAY['alarm','reply','article']
       AND channels->>'alarm' IN ('off','mini','service') AND channels->>'reply' IN ('off','mini','service')
       AND channels->>'article' IN ('off','mini','service')
       AND (service_id IS NOT NULL OR NOT (channels @> '{"alarm":"service"}' OR channels @> '{"reply":"service"}'
           OR channels @> '{"article":"service"}')))
);
ALTER TABLE public.product_mini_member OWNER TO yhcpower_app;
REVOKE ALL ON public.product_mini_member FROM PUBLIC,yhcpower_runtime;
CREATE TABLE public.product_mini_scan(
  id text PRIMARY KEY CHECK(id ~ '^[0-9a-f]{32}$' AND left(id,8)<>'ad3c15a0'),
  web_consumer boolean NOT NULL DEFAULT false,
  desktop_hash text NOT NULL CHECK(desktop_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  open_id text,
  known_user uuid REFERENCES public.product_user_account(user_id),
  confirmed_user uuid REFERENCES public.product_user_account(user_id)
);
ALTER TABLE public.product_mini_scan OWNER TO yhcpower_app;
REVOKE ALL ON public.product_mini_scan FROM PUBLIC,yhcpower_runtime;
CREATE INDEX product_mini_scan_expiry ON public.product_mini_scan(expires_at);
ALTER TABLE public.product_user_session ADD COLUMN mini_desktop boolean NOT NULL DEFAULT false;

-- Only the owning service can enqueue/retract messages. No client-writable recipient,
-- article text or external URL. Use a separate publication check when opening a source.
CREATE TABLE public.product_mini_inbox(
    user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
    kind text NOT NULL CHECK (kind IN ('reply','article')),
    event_id text NOT NULL CHECK (event_id ~ '^[a-zA-Z0-9_-]{1,100}$'),
    article_id text CHECK (article_id ~ '^[a-zA-Z0-9_-]{1,100}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    withdrawn_at timestamptz,
    PRIMARY KEY (user_id,kind,event_id),
    CHECK ((kind='article')=(article_id IS NOT NULL))
);
ALTER TABLE public.product_mini_inbox OWNER TO yhcpower_app;
REVOKE ALL ON public.product_mini_inbox FROM PUBLIC,yhcpower_runtime;
CREATE INDEX product_mini_inbox_time ON public.product_mini_inbox(user_id,created_at DESC)
    WHERE withdrawn_at IS NULL;

CREATE FUNCTION public.product_mini_entry(operation text, body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
    mini constant text := 'wx0000000000000001';
    scan public.product_mini_scan%ROWTYPE;
    acct public.product_user_account%ROWTYPE;
    found_session record;
    owner_id uuid;
    proof text := body->>'proof';
    oid text := body->>'openId';
    expiry timestamptz;
    keep boolean := COALESCE((body->>'remember')::boolean,false);
BEGIN
    IF operation='mini-web-check' THEN
        SELECT m.user_id INTO owner_id FROM public.product_mini_member m
          JOIN public.product_user_session s USING(user_id)
          JOIN public.product_user_account u USING(user_id)
          WHERE s.token_hash=proof AND NOT s.mini_desktop AND s.expires_at>now() AND u.status='ACTIVE'
          AND s.local_wechat_issued_at IS NULL;
        IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
        RETURN jsonb_build_object('userId',owner_id);
    END IF;
    IF operation='mini-session' THEN
        SELECT s.user_id,u.login_name,u.display_name,s.local_wechat_issued_at,s.expires_at,
               s.local_wechat_remember,w.open_id
          INTO found_session FROM public.product_user_session s
          JOIN public.product_user_account u USING(user_id)
          JOIN public.product_mini_member w ON w.user_id=u.user_id
         WHERE s.token_hash=proof AND s.mini_desktop AND u.status='ACTIVE'
           AND s.expires_at>now() AND s.local_wechat_issued_at<=now() FOR UPDATE OF s;
        IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
        IF body->>'next' IS NOT NULL THEN
            IF NOT found_session.local_wechat_remember OR body->>'next' !~ '^[a-f0-9]{64}$' THEN
                RETURN '{}'::jsonb;
            END IF;
            UPDATE public.product_user_session SET token_hash=body->>'next',
                local_wechat_issued_at=now(),expires_at=now()+interval '168 hours'
              WHERE token_hash=proof AND mini_desktop
              RETURNING expires_at,local_wechat_issued_at INTO found_session.expires_at,found_session.local_wechat_issued_at;
        END IF;
        RETURN jsonb_build_object('userId',found_session.user_id,'loginName',found_session.login_name,
          'displayName',found_session.display_name,'wechatAppId',mini,'wechatOpenId',found_session.open_id,
          'expiresAt',found_session.expires_at,'expiresAtEpochSeconds',floor(extract(epoch FROM found_session.expires_at))::bigint,
          'issuedAtEpochSeconds',floor(extract(epoch FROM found_session.local_wechat_issued_at))::bigint);
    END IF;
    IF operation IN ('mini-notices','mini-preference','mini-owner','mini-web','mini-channel',
                     'mini-follow','mini-unfollow','mini-destination','mini-profile','mini-lookup') THEN
        IF body->>'appId' IS DISTINCT FROM mini OR body ? 'unionId' THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
        SELECT m.user_id INTO owner_id FROM public.product_mini_member m
            JOIN public.product_user_account u USING(user_id)
            WHERE m.open_id=oid AND u.status='ACTIVE' FOR UPDATE OF m;
        IF owner_id IS NULL THEN
            IF operation IN ('mini-web','mini-lookup') THEN RETURN '{}'::jsonb; END IF;
            RAISE EXCEPTION 'ACCOUNT_SESSION_REQUIRED';
        END IF;
        IF operation='mini-lookup' THEN
            RETURN jsonb_build_object('displayName',(SELECT display_name FROM public.product_user_account WHERE user_id=owner_id));
        END IF;
        IF operation='mini-profile' THEN
            IF btrim(coalesce(body->>'displayName',''))='' OR length(body->>'displayName')>30 OR body->>'displayName' ~ '[[:cntrl:]]' THEN
                RAISE EXCEPTION 'WECHAT_LOGIN_INPUT';
            END IF;
            UPDATE public.product_user_account SET display_name=btrim(body->>'displayName') WHERE user_id=owner_id AND status='ACTIVE';
            IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_SESSION_REQUIRED'; END IF;
            RETURN '{"state":"saved"}';
        END IF;
        IF operation='mini-owner' THEN RETURN jsonb_build_object('userId',owner_id); END IF;
        IF operation='mini-web' THEN
            PERFORM 1 FROM public.product_user_account WHERE user_id=owner_id AND status='ACTIVE' FOR UPDATE;
            IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_SESSION_REQUIRED'; END IF;
            DELETE FROM public.product_user_session WHERE user_id=owner_id AND expires_at<=now();
            IF (SELECT count(*) FROM public.product_user_session WHERE user_id=owner_id)>=32 THEN
                RAISE EXCEPTION 'WECHAT_LOGIN_THROTTLED';
            END IF;
            INSERT INTO public.product_user_session(token_hash,user_id,expires_at)
              VALUES(body->>'tokenHash',owner_id,now()+interval '8 hours');
            RETURN jsonb_build_object('userId',owner_id);
        END IF;
        -- This internal destination is never returned to a phone or desktop.
        IF operation='mini-destination' THEN
            SELECT * INTO found_session FROM public.product_mini_member WHERE user_id=owner_id;
            RETURN jsonb_build_object('serviceId',found_session.service_id,'channels',found_session.channels);
        END IF;
        IF operation='mini-follow' THEN
            IF COALESCE(body->>'serviceId','') !~ '^[A-Za-z0-9_-]{1,128}$' THEN RAISE EXCEPTION 'WECHAT_LOGIN_INPUT'; END IF;
            UPDATE public.product_mini_member SET service_id=body->>'serviceId'
              WHERE user_id=owner_id AND (service_id IS NULL OR service_id=body->>'serviceId');
            IF NOT FOUND THEN RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT'; END IF;
            RETURN '{"state":"bound"}';
        ELSIF operation='mini-unfollow' THEN
            UPDATE public.product_mini_member SET service_id=NULL,
              channels=(SELECT jsonb_object_agg(key, CASE WHEN value='service' THEN 'off' ELSE value END)
                        FROM jsonb_each_text(channels))
              WHERE user_id=owner_id;
        ELSIF operation='mini-channel' THEN
            IF coalesce(body->>'topic','') NOT IN ('alarm','reply','article')
              OR coalesce(body->>'via','') NOT IN ('off','mini','service') THEN RAISE EXCEPTION 'WECHAT_LOGIN_INPUT'; END IF;
            IF body->>'via'='service' AND NOT EXISTS (SELECT 1 FROM public.product_mini_member
                 WHERE user_id=owner_id AND service_id IS NOT NULL) THEN RAISE EXCEPTION 'MINI_FOLLOW_REQUIRED'; END IF;
            UPDATE public.product_mini_member SET channels=jsonb_set(channels,ARRAY[body->>'topic'],body->'via')
              WHERE user_id=owner_id;
        END IF;
        IF operation='mini-preference' THEN
            IF jsonb_typeof(body->'enabled') IS DISTINCT FROM 'boolean' OR COALESCE(body->>'topic','') NOT IN ('article','reply')
                THEN RAISE EXCEPTION 'WECHAT_LOGIN_INPUT'; END IF;
            UPDATE public.product_mini_member SET
              replies_since=CASE WHEN body->>'topic'<>'reply' THEN replies_since
                WHEN (body->>'enabled')::boolean THEN coalesce(replies_since,now()) END,
              articles_since=CASE WHEN body->>'topic'<>'article' THEN articles_since
                WHEN (body->>'enabled')::boolean THEN coalesce(articles_since,now()) END
              WHERE user_id=owner_id;
        END IF;
        SELECT * INTO found_session FROM public.product_mini_member WHERE user_id=owner_id;
        RETURN jsonb_build_object('channels',found_session.channels,'serviceBound',found_session.service_id IS NOT NULL,'preferences',jsonb_build_object(
            'reply',found_session.replies_since IS NOT NULL,'article',found_session.articles_since IS NOT NULL),
          'rows',COALESCE((
          SELECT jsonb_agg(jsonb_build_object('kind',i.kind,'article',i.article_id,
                'at',floor(extract(epoch FROM i.created_at))::bigint,
                'title',CASE WHEN i.kind='reply' THEN '你参与的交流有新回复' ELSE '你订阅的文章有更新' END)
                ORDER BY i.created_at DESC,i.event_id)
          FROM (SELECT kind,article_id,created_at,event_id FROM public.product_mini_inbox
                WHERE user_id=owner_id AND withdrawn_at IS NULL AND created_at<=now()
                  AND created_at>=CASE kind WHEN 'reply' THEN found_session.replies_since ELSE found_session.articles_since END
                ORDER BY created_at DESC,event_id LIMIT 50) i
        ),'[]'::jsonb));
    END IF;
    IF operation='mini-start' THEN
        DELETE FROM public.product_mini_scan WHERE expires_at<=now();
        INSERT INTO public.product_mini_scan(id,desktop_hash,expires_at,web_consumer)
          VALUES (body->>'id',proof,now()+interval '5 minutes',coalesce((body->>'web')::boolean,false)) RETURNING expires_at INTO expiry;
        RETURN jsonb_build_object('expiresAt',expiry);
    END IF;
    IF operation<>'mini-register-self' THEN
        SELECT * INTO scan FROM public.product_mini_scan WHERE id=body->>'id' FOR UPDATE;
        IF NOT FOUND OR scan.expires_at<=now() THEN RETURN '{"state":"expired"}'; END IF;
    END IF;
    IF operation IN ('mini-poll','mini-cancel') THEN
        IF proof IS DISTINCT FROM scan.desktop_hash THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
        IF operation='mini-cancel' THEN
            DELETE FROM public.product_mini_scan WHERE id=scan.id;
            RETURN '{"state":"used"}';
        END IF;
        IF scan.confirmed_user IS NULL THEN
            RETURN jsonb_build_object('state',CASE WHEN scan.open_id IS NULL THEN 'waiting' ELSE 'scanned' END);
        END IF;
        SELECT * INTO acct FROM public.product_user_account WHERE user_id=scan.confirmed_user AND status='ACTIVE' FOR UPDATE;
        IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.product_mini_member
               WHERE open_id=scan.open_id AND user_id=acct.user_id) THEN
            RAISE EXCEPTION 'WECHAT_LOGIN_SESSION';
        END IF;
        DELETE FROM public.product_user_session WHERE user_id=acct.user_id AND expires_at<=now();
        IF (SELECT count(*) FROM public.product_user_session WHERE user_id=acct.user_id)>=32 THEN
            RAISE EXCEPTION 'WECHAT_LOGIN_THROTTLED';
        END IF;
        keep:=keep AND NOT scan.web_consumer;
        expiry:=now()+CASE WHEN keep THEN interval '168 hours' ELSE interval '8 hours' END;
        INSERT INTO public.product_user_session(token_hash,user_id,expires_at,local_wechat_issued_at,
                                               local_wechat_remember,mini_desktop)
          VALUES(body->>'tokenHash',acct.user_id,expiry,CASE WHEN NOT scan.web_consumer THEN now() END,CASE WHEN NOT scan.web_consumer THEN keep END,NOT scan.web_consumer);
        DELETE FROM public.product_mini_scan WHERE id=scan.id;
        RETURN jsonb_build_object('state','confirmed','user',jsonb_build_object('userId',acct.user_id,
          'loginName',acct.login_name,'displayName',acct.display_name),'expiresAtEpochSeconds',floor(extract(epoch FROM expiry))::bigint);
    END IF;
    IF operation NOT IN ('mini-identify','mini-register','mini-confirm','mini-register-self')
        OR body->>'appId' IS DISTINCT FROM mini OR COALESCE(oid,'') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR scan.confirmed_user IS NOT NULL OR body ? 'unionId' THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
    -- The app-scoped identity is authoritative. Never match by follows, phone, nickname or UnionID.
    PERFORM pg_advisory_xact_lock(108,hashtext(mini||':'||oid));
    SELECT m.user_id INTO owner_id FROM public.product_mini_member m WHERE m.open_id=oid;
    IF owner_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.product_user_account
             WHERE user_id=owner_id AND status='ACTIVE') THEN RAISE EXCEPTION 'ACCOUNT_SESSION_REQUIRED'; END IF;
    IF operation='mini-identify' THEN
        IF scan.open_id IS NOT NULL AND scan.open_id<>oid THEN RAISE EXCEPTION 'WECHAT_LOGIN_SESSION'; END IF;
        UPDATE public.product_mini_scan SET open_id=oid,known_user=owner_id WHERE id=scan.id;
        RETURN jsonb_build_object('state',CASE WHEN owner_id IS NULL THEN 'register' ELSE 'known' END);
    END IF;
    IF operation<>'mini-register-self' AND (scan.open_id IS DISTINCT FROM oid
          OR scan.known_user IS DISTINCT FROM owner_id OR (operation='mini-confirm')<>(owner_id IS NOT NULL)) THEN
        RAISE EXCEPTION 'WECHAT_LOGIN_SESSION';
    END IF;
    IF owner_id IS NULL THEN
        IF COALESCE(body->>'loginName','') !~ '^wx-mini-[a-f0-9]{20}$'
          OR COALESCE(body->>'passwordHash','') !~ '^scrypt:16384:8:1:[0-9a-f]{32}:[0-9a-f]{128}$' THEN
          RAISE EXCEPTION 'WECHAT_LOGIN_INPUT';
        END IF;
        IF body ? 'displayName' AND (btrim(coalesce(body->>'displayName',''))='' OR length(body->>'displayName')>30
          OR body->>'displayName' ~ '[[:cntrl:]]') THEN RAISE EXCEPTION 'WECHAT_LOGIN_INPUT'; END IF;
        INSERT INTO public.product_user_account(login_name,display_name,status,password_hash)
          VALUES(body->>'loginName',coalesce(btrim(body->>'displayName'),'微信用户'),'ACTIVE',body->>'passwordHash') RETURNING user_id INTO owner_id;
        INSERT INTO public.product_mini_member(open_id,user_id) VALUES(oid,owner_id);
    END IF;
    IF operation='mini-register-self' THEN RETURN '{"state":"registered"}'; END IF;
    UPDATE public.product_mini_scan SET confirmed_user=owner_id WHERE id=scan.id;
    RETURN '{"state":"confirmed"}';
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'WECHAT_IDENTITY_CONFLICT';
END;
$$;
ALTER FUNCTION public.product_mini_entry(text,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_mini_entry(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_mini_entry(text,jsonb) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000136_product_mini_entry');
COMMIT;
