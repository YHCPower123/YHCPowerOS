BEGIN;

ALTER TABLE public.payment_settings ADD COLUMN welcome_login_points integer CHECK (welcome_login_points >= 0);
GRANT SELECT (revision, welcome_login_points) ON public.payment_settings TO yhcpower_app;
ALTER TABLE public.product_wallet_hold ALTER COLUMN reserved_points TYPE bigint;
ALTER TABLE public.product_wallet_ledger ALTER COLUMN delta TYPE bigint;

CREATE TABLE public.product_welcome_login (
    user_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id) ON DELETE CASCADE,
    awarded_at timestamptz
);
ALTER TABLE public.product_welcome_login OWNER TO yhcpower_app;
REVOKE ALL ON public.product_welcome_login FROM PUBLIC, yhcpower_runtime;

ALTER TABLE public.product_wallet_ledger DROP CONSTRAINT product_wallet_ledger_check;
ALTER TABLE public.product_wallet_ledger ADD CONSTRAINT product_wallet_ledger_check
    CHECK (delta > 0 OR (order_id IS NULL AND delta < 0));
CREATE UNIQUE INDEX product_wallet_one_welcome_login ON public.product_wallet_ledger(user_id)
    WHERE order_id IS NULL AND delta > 0;

CREATE FUNCTION public.product_enroll_welcome_login() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    INSERT INTO public.product_welcome_login (user_id) VALUES (NEW.user_id);
    RETURN NEW;
END;
$$;
ALTER FUNCTION public.product_enroll_welcome_login() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_enroll_welcome_login() FROM PUBLIC, yhcpower_runtime;
CREATE TRIGGER product_enroll_welcome_login AFTER INSERT ON public.product_user_account
    FOR EACH ROW EXECUTE FUNCTION public.product_enroll_welcome_login();

CREATE FUNCTION public.product_award_welcome_login() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    welcome_points integer;
BEGIN
    UPDATE public.product_welcome_login SET awarded_at = now()
    WHERE user_id = NEW.user_id AND awarded_at IS NULL;
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    SELECT welcome_login_points INTO welcome_points FROM public.payment_settings
    WHERE welcome_login_points IS NOT NULL ORDER BY revision DESC LIMIT 1;
    welcome_points := COALESCE(welcome_points, 2000);
    IF welcome_points = 0 THEN
        RETURN NEW;
    END IF;

    INSERT INTO public.product_wallet (user_id, available_points) VALUES (NEW.user_id, welcome_points)
    ON CONFLICT (user_id) DO UPDATE SET available_points = product_wallet.available_points + EXCLUDED.available_points;
    INSERT INTO public.product_wallet_ledger (event_id, user_id, delta)
    VALUES (gen_random_uuid(), NEW.user_id, welcome_points);
    RETURN NEW;
END;
$$;
ALTER FUNCTION public.product_award_welcome_login() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_award_welcome_login() FROM PUBLIC, yhcpower_runtime;
CREATE TRIGGER product_award_welcome_login AFTER INSERT ON public.product_user_session
    FOR EACH ROW EXECUTE FUNCTION public.product_award_welcome_login();

INSERT INTO public.schema_migration(version) VALUES ('000117_product_welcome_login');
COMMIT;
