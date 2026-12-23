DO $test$
DECLARE owner uuid; result jsonb; suffix text := replace(gen_random_uuid()::text,'-','');
  remembered text := encode(sha256((suffix||'remembered')::bytea),'hex');
  rotated text := encode(sha256((suffix||'rotated')::bytea),'hex');
  short_session text := encode(sha256((suffix||'short')::bytea),'hex');
  legacy text := encode(sha256((suffix||'legacy')::bytea),'hex');
  proof text := repeat('f',64);
BEGIN
  INSERT INTO public.product_user_account(login_name,display_name,status,password_hash)
    VALUES ('wx-demo-'||left(suffix,20),'Synthetic session fixture','ACTIVE',repeat('a',80)) RETURNING user_id INTO owner;
  INSERT INTO wechat_acceptance.subject(user_id,wechat_identity) VALUES(owner,'test-'||suffix);
  INSERT INTO wechat_acceptance.challenge(id,proof,user_id) VALUES(suffix,proof,owner);
  result := wechat_acceptance.action('poll',jsonb_build_object('id',suffix,'proof',proof,'remember',true,'tokenHash',remembered));
  ASSERT result->>'state'='confirmed', 'remembered QR confirmation';
  result := wechat_acceptance.desktop_session(remembered,NULL);
  ASSERT result IS NOT NULL AND result->>'userId'=owner::text
    AND (result->>'expiresAtEpochSeconds')::bigint-(result->>'issuedAtEpochSeconds')::bigint=604800, 'QR grants seven days';
  UPDATE public.product_user_session SET local_wechat_issued_at=now()-interval '144 hours',expires_at=now()+interval '24 hours' WHERE token_hash=remembered;
  result := wechat_acceptance.desktop_session(remembered,rotated);
  ASSERT result IS NOT NULL AND result->>'userId'=owner::text
    AND (result->>'expiresAtEpochSeconds')::bigint=floor(extract(epoch FROM now()+interval '168 hours'))::bigint, 'renewal from click time';
  ASSERT wechat_acceptance.desktop_session(remembered,NULL) IS NULL, 'old token no longer grants directory access';
  ASSERT wechat_acceptance.desktop_session(remembered,short_session) IS NULL, 'old token cannot be replayed';
  UPDATE public.product_user_session SET local_wechat_issued_at=now()-interval '169 hours',expires_at=now()-interval '1 hour' WHERE token_hash=rotated;
  ASSERT wechat_acceptance.desktop_session(rotated,remembered) IS NULL, 'expired token requires QR';
  INSERT INTO wechat_acceptance.challenge(id,proof,user_id) VALUES(reverse(suffix),proof,owner);
  result := wechat_acceptance.action('poll',jsonb_build_object('id',reverse(suffix),'proof',proof,'remember',false,'tokenHash',short_session));
  ASSERT result->>'state'='confirmed', 'single-session QR confirmation';
  result := wechat_acceptance.desktop_session(short_session,NULL);
  ASSERT result IS NOT NULL AND (result->>'expiresAtEpochSeconds')::bigint-(result->>'issuedAtEpochSeconds')::bigint=28800, 'single session directory access';
  ASSERT wechat_acceptance.desktop_session(short_session,remembered) IS NULL, 'opt-out cannot silently renew';
  INSERT INTO public.product_user_session VALUES (legacy,owner,now()+interval '1 day');
  ASSERT wechat_acceptance.desktop_session(legacy,NULL) IS NULL AND wechat_acceptance.desktop_session(legacy,remembered) IS NULL, 'old sessions keep their separate behavior';
  DELETE FROM public.product_user_session WHERE token_hash=short_session;
  ASSERT wechat_acceptance.desktop_session(short_session,NULL) IS NULL, 'revoked token cannot authorize directory';
END $test$;
