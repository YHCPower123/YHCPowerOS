BEGIN;
CREATE OR REPLACE FUNCTION public.product_record_verified_phone(owner_id uuid, phone_number text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF coalesce(phone_number, '') !~ '^1[3-9][0-9]{9}$' THEN RETURN false; END IF;
    PERFORM 1 FROM public.product_user_account WHERE user_id=owner_id AND status='ACTIVE' FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO public.staging_wechat_phone(user_id,phone) VALUES(owner_id,phone_number)
    ON CONFLICT (user_id) DO NOTHING;
    RETURN EXISTS (SELECT 1 FROM public.staging_wechat_phone WHERE user_id=owner_id AND phone=phone_number);
EXCEPTION WHEN unique_violation THEN RETURN false;
END;
$$;
DELETE FROM public.schema_migration WHERE version='000140_mini_phone_transfer';
COMMIT;
