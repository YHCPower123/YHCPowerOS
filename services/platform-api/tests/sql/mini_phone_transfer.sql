-- Synthetic fixtures only, run in a freshly initialized isolated database.
BEGIN;
DO $test$
DECLARE
    old_owner uuid; new_owner uuid; other uuid; plain uuid;
    phone_a constant text := '13500000001'; phone_b constant text := '13500000002';
BEGIN
    INSERT INTO public.product_user_account(login_name,display_name,status,password_hash)
      VALUES('phone-old','旧账号','ACTIVE','synthetic') RETURNING user_id INTO old_owner;
    INSERT INTO public.product_user_account(login_name,display_name,status,password_hash)
      VALUES('phone-new','新账号','ACTIVE','synthetic') RETURNING user_id INTO new_owner;
    INSERT INTO public.product_user_account(login_name,display_name,status,password_hash)
      VALUES('phone-other','另一新账号','ACTIVE','synthetic') RETURNING user_id INTO other;
    INSERT INTO public.product_user_account(login_name,display_name,status,password_hash)
      VALUES('phone-plain','另一旧账号','ACTIVE','synthetic') RETURNING user_id INTO plain;
    INSERT INTO public.product_mini_member(open_id,user_id) VALUES('phone-new',new_owner),('phone-other',other);
    ASSERT public.product_record_verified_phone(old_owner,phone_a);
    -- Accounts outside the mini program never take a number.
    ASSERT NOT public.product_record_verified_phone(plain,phone_a);
    ASSERT public.product_phone_verified(old_owner);
    -- The new account takes it, once and repeatably.
    ASSERT public.product_record_verified_phone(new_owner,phone_a);
    ASSERT public.product_record_verified_phone(new_owner,phone_a);
    ASSERT public.product_phone_verified(new_owner) AND NOT public.product_phone_verified(old_owner);
    -- Another mini-program account cannot take it, and the old account cannot take it back.
    ASSERT NOT public.product_record_verified_phone(other,phone_a);
    ASSERT NOT public.product_record_verified_phone(old_owner,phone_a);
    -- An account that already has a number neither changes it nor takes one from elsewhere.
    ASSERT public.product_record_verified_phone(plain,phone_b);
    ASSERT NOT public.product_record_verified_phone(new_owner,phone_b);
    ASSERT public.product_phone_verified(plain) AND public.product_phone_verified(new_owner);
END $test$;
ROLLBACK;
