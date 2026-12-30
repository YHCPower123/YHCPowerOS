BEGIN;
-- A sign-in started in an OEM client names the OEM organization of its installation package. When that sign-in
-- registers a new account, the account belongs to the OEM user, like one that came through the promotion link.
CREATE TABLE public.product_mini_scan_source(
    scan_id text PRIMARY KEY REFERENCES public.product_mini_scan(id) ON DELETE CASCADE,
    referrer_id uuid NOT NULL REFERENCES public.product_user_account(user_id)
);
ALTER TABLE public.product_mini_scan_source OWNER TO yhcpower_app;
REVOKE ALL ON public.product_mini_scan_source FROM PUBLIC,yhcpower_runtime;

-- An unknown organization or an ended benefit starts an ordinary sign-in.
CREATE FUNCTION public.product_mini_start_from(operation text, body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb;
BEGIN
    IF operation IS DISTINCT FROM 'mini-start' THEN RAISE EXCEPTION 'WECHAT_LOGIN_INPUT'; END IF;
    result := public.product_mini_entry('mini-start', body - 'organization');
    INSERT INTO public.product_mini_scan_source(scan_id,referrer_id)
      SELECT body->>'id', packaged.administrator_id FROM public.product_oem_entitlement packaged
      WHERE packaged.organization_id=(body->>'organization')::uuid
        AND EXISTS(SELECT 1 FROM public.product_oem_active_entitlement active
                   WHERE active.administrator_id=packaged.administrator_id);
    RETURN result;
END;
$$;
ALTER FUNCTION public.product_mini_start_from(text,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_mini_start_from(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_mini_start_from(text,jsonb) TO yhcpower_runtime;

-- product_mini_entry confirms a scan whose WeChat was unknown only by registering it, in the same transaction.
CREATE FUNCTION public.product_mini_scan_registered() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
    INSERT INTO public.product_referral_invite(referrer_id)
      SELECT referrer_id FROM public.product_mini_scan_source WHERE scan_id=NEW.id ON CONFLICT DO NOTHING;
    INSERT INTO public.product_referral_binding(referred_id,referrer_id)
      SELECT NEW.confirmed_user,referrer_id FROM public.product_mini_scan_source WHERE scan_id=NEW.id
      ON CONFLICT (referred_id) DO NOTHING;
    RETURN NEW;
END;
$$;
ALTER FUNCTION public.product_mini_scan_registered() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_mini_scan_registered() FROM PUBLIC,yhcpower_runtime;
CREATE TRIGGER product_mini_scan_registered AFTER UPDATE OF confirmed_user ON public.product_mini_scan
    FOR EACH ROW WHEN (OLD.confirmed_user IS NULL AND NEW.confirmed_user IS NOT NULL AND NEW.known_user IS NULL)
    EXECUTE FUNCTION public.product_mini_scan_registered();
INSERT INTO public.schema_migration(version) VALUES('000179_oem_registration');
COMMIT;
