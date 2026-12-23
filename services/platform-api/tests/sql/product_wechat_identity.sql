BEGIN;

INSERT INTO public.product_user_account(user_id, login_name, display_name, password_hash, status)
VALUES ('83f3b7b1-5ae0-45e2-a6d8-1daf0df20471', 'wechat-fixture-one', 'Fixture 1', 'fixture', 'ACTIVE'),
       ('8a2f9837-9d73-470a-84e2-9c4330d76a2b', 'wechat-fixture-two', 'Fixture 2', 'fixture', 'ACTIVE');

SET LOCAL ROLE yhcpower_runtime;
DO $$
DECLARE
    official constant text := 'wx0000000000000002';
    mini constant text := 'wx0000000000000001';
    first_user constant uuid := '83f3b7b1-5ae0-45e2-a6d8-1daf0df20471';
    second_user constant uuid := '8a2f9837-9d73-470a-84e2-9c4330d76a2b';
BEGIN
    IF has_table_privilege(current_user, 'public.product_wechat_open_identity', 'INSERT')
        OR has_table_privilege(current_user, 'public.product_wechat_union_identity', 'SELECT') THEN
        RAISE EXCEPTION 'Runtime can bypass the binding function';
    END IF;
    IF public.product_wechat_identity(official, 'fixture-open', NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'Lookup created an account';
    END IF;
    IF public.product_wechat_identity(official, 'fixture-open', 'fixture-union', first_user) IS DISTINCT FROM first_user
        OR public.product_wechat_identity(official, 'fixture-open', NULL) IS DISTINCT FROM first_user
        OR public.product_wechat_identity(mini, 'fixture-open', NULL) IS NOT NULL
        OR public.product_wechat_identity(mini, 'fixture-mini', 'fixture-union') IS DISTINCT FROM first_user
        OR public.product_wechat_identity(mini, 'fixture-mini', 'fixture-union', first_user) IS DISTINCT FROM first_user
        OR public.product_wechat_identity(mini, 'fixture-mini', 'fixture-union', first_user) IS DISTINCT FROM first_user THEN
        RAISE EXCEPTION 'Incorrect cross-app identity or retry behavior';
    END IF;
    BEGIN
        PERFORM public.product_wechat_identity(official, 'fixture-two', 'fixture-union', second_user);
        RAISE EXCEPTION 'Existing UnionID was reassigned';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'WECHAT_IDENTITY_CONFLICT' THEN RAISE; END IF;
    END;
    PERFORM public.product_wechat_identity(official, 'fixture-two', 'fixture-second-union', second_user);
    BEGIN
        PERFORM public.product_wechat_identity(official, 'fixture-two', 'fixture-union');
        RAISE EXCEPTION 'Conflicting OpenID and UnionID matched';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'WECHAT_IDENTITY_CONFLICT' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.product_wechat_identity(mini, 'fixture-new-mini', 'fixture-union');
        RAISE EXCEPTION 'Second OpenID matched the same account and app';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'WECHAT_IDENTITY_CONFLICT' THEN RAISE; END IF;
    END;
END;
$$;
ROLLBACK;
