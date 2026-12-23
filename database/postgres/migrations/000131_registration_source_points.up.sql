BEGIN;

ALTER TABLE public.payment_settings ADD COLUMN referral_reward_points integer CHECK (referral_reward_points >= 0);
GRANT SELECT (revision, referral_reward_points) ON public.payment_settings TO yhcpower_app;

INSERT INTO public.payment_settings (revision, settings, welcome_login_points, referral_reward_points)
SELECT revision + 1, settings, 3000, 2000 FROM public.payment_settings ORDER BY revision DESC LIMIT 1;

ALTER TABLE public.product_wallet_ledger
    ADD COLUMN referral_referred_id uuid UNIQUE REFERENCES public.product_referral_binding(referred_id),
    ADD CONSTRAINT product_wallet_referral_credit CHECK (
        referral_referred_id IS NULL OR (order_id IS NULL AND delta > 0)
    );
DROP INDEX public.product_wallet_one_welcome_login;
CREATE UNIQUE INDEX product_wallet_one_welcome_login ON public.product_wallet_ledger(user_id)
    WHERE order_id IS NULL AND referral_referred_id IS NULL AND delta > 0;

CREATE FUNCTION public.product_award_referral_points() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    points integer;
BEGIN
    SELECT referral_reward_points INTO points FROM public.payment_settings
    WHERE referral_reward_points IS NOT NULL ORDER BY revision DESC LIMIT 1;
    IF coalesce(points, 0) = 0 THEN
        RETURN NEW;
    END IF;

    INSERT INTO public.product_wallet (user_id, available_points) VALUES (NEW.referrer_id, points)
    ON CONFLICT (user_id) DO UPDATE SET available_points = product_wallet.available_points + EXCLUDED.available_points;
    INSERT INTO public.product_wallet_ledger (event_id, user_id, delta, referral_referred_id)
    VALUES (gen_random_uuid(), NEW.referrer_id, points, NEW.referred_id);
    RETURN NEW;
END;
$$;
ALTER FUNCTION public.product_award_referral_points() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_award_referral_points() FROM PUBLIC, yhcpower_runtime;
CREATE TRIGGER product_award_referral_points AFTER INSERT ON public.product_referral_binding
    FOR EACH ROW EXECUTE FUNCTION public.product_award_referral_points();

CREATE FUNCTION public.account_management_product_referrals(owner uuid, page_offset integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'userId', page.referred_id, 'displayName', page.display_name,
        'registeredAt', page.created_at, 'rewardPoints', page.reward_points
    ) ORDER BY page.bound_at DESC, page.referred_id), '[]'::jsonb)
    FROM (
        SELECT binding.referred_id, binding.created_at AS bound_at, account.display_name, account.created_at,
               coalesce(ledger.delta, 0) AS reward_points
        FROM public.product_referral_binding binding
        JOIN public.product_user_account account ON account.user_id=binding.referred_id
        LEFT JOIN public.product_wallet_ledger ledger
          ON ledger.referral_referred_id=binding.referred_id AND ledger.user_id=binding.referrer_id
        WHERE binding.referrer_id=owner
        ORDER BY binding.created_at DESC, binding.referred_id OFFSET page_offset LIMIT 51
    ) page;
$$;
ALTER FUNCTION public.account_management_product_referrals(uuid, integer) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.account_management_product_referrals(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.account_management_product_referrals(uuid, integer) TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000131_registration_source_points');
COMMIT;
