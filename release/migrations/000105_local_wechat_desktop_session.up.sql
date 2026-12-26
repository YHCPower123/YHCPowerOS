BEGIN;
-- Only sessions issued by a confirmed local QR challenge carry this metadata.
ALTER TABLE public.product_user_session
  ADD COLUMN local_wechat_issued_at timestamptz,
  ADD COLUMN local_wechat_remember boolean,
  ADD CHECK ((local_wechat_issued_at IS NULL) = (local_wechat_remember IS NULL));

DO $patch$
DECLARE definition text; anchor text := 'INSERT INTO public.product_user_session VALUES(b->>''tokenHash'',a.user_id,expiry);';
BEGIN
  SELECT pg_get_functiondef('wechat_acceptance.action(text,jsonb)'::regprocedure) INTO definition;
  IF length(definition)-length(replace(definition,anchor,'')) IS DISTINCT FROM length(anchor) THEN
    RAISE EXCEPTION 'LOCAL_WECHAT_ISSUE_ANCHOR_MISSING';
  END IF;
  EXECUTE replace(definition,anchor,
    'INSERT INTO public.product_user_session(token_hash,user_id,expires_at,local_wechat_issued_at,local_wechat_remember)'
    || ' VALUES(b->>''tokenHash'',a.user_id,expiry,now(),COALESCE(b->''remember''=''true''::jsonb,false));');
END $patch$;

CREATE FUNCTION wechat_acceptance.desktop_session(current_hash text, next_hash text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE row_data record;
BEGIN
  IF current_hash IS NULL OR current_hash !~ '^[a-f0-9]{64}$' OR
    (next_hash IS NOT NULL AND (next_hash !~ '^[a-f0-9]{64}$' OR next_hash=current_hash)) THEN
    RETURN NULL;
  END IF;
  IF next_hash IS NOT NULL THEN
    -- UPDATE and its predicate are atomic; the same old token cannot renew twice.
    UPDATE public.product_user_session s
       SET token_hash=next_hash, local_wechat_issued_at=now(), expires_at=now()+interval '168 hours'
     WHERE s.token_hash=current_hash AND s.expires_at>now() AND s.local_wechat_remember
       AND EXISTS (SELECT 1 FROM public.product_user_account u
           JOIN wechat_acceptance.subject w USING(user_id)
           WHERE u.user_id=s.user_id AND u.status='ACTIVE' AND w.wechat_identity ~ '^(demo|test)-[a-z0-9-]{12,96}$');
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  SELECT u.user_id,u.login_name,u.display_name,s.expires_at,s.local_wechat_issued_at
    INTO row_data FROM public.product_user_session s
    JOIN public.product_user_account u USING(user_id)
    JOIN wechat_acceptance.subject w USING(user_id)
    WHERE s.token_hash=COALESCE(next_hash,current_hash) AND s.expires_at>now()
      AND s.local_wechat_issued_at<=now() AND u.status='ACTIVE'
      AND w.wechat_identity ~ '^(demo|test)-[a-z0-9-]{12,96}$';
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('userId',row_data.user_id,'loginName',row_data.login_name,
    'displayName',row_data.display_name,'expiresAt',row_data.expires_at,
    'expiresAtEpochSeconds',floor(extract(epoch FROM row_data.expires_at))::bigint,
    'issuedAtEpochSeconds',floor(extract(epoch FROM row_data.local_wechat_issued_at))::bigint);
END $$;
ALTER FUNCTION wechat_acceptance.desktop_session(text,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION wechat_acceptance.desktop_session(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wechat_acceptance.desktop_session(text,text) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000105_local_wechat_desktop_session');
COMMIT;
