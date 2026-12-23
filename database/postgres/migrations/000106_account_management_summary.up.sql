BEGIN;

GRANT SELECT (user_id, detail) ON public.consumption_billing_record TO yhcpower_app;

CREATE FUNCTION public.account_management_summaries(ids uuid[], include_local_wallet boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  profile record;
  wallet jsonb;
  consumption jsonb;
  items jsonb := '[]'::jsonb;
BEGIN
  IF coalesce(cardinality(ids),0) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'ACCOUNT_INPUT_INVALID';
  END IF;
  FOR profile IN
    SELECT user_id, created_at FROM public.product_user_account WHERE user_id=ANY(ids)
  LOOP
    wallet := NULL;
    IF include_local_wallet AND to_regclass('wechat_acceptance.subject') IS NOT NULL THEN
      SELECT jsonb_build_object(
        'phone', left(s.phone,3)||'****'||right(s.phone,4),
        'entitlements', coalesce((SELECT jsonb_agg(g.sku ORDER BY g.sku) FROM wechat_acceptance.grants g
          WHERE g.user_id=s.user_id),'[]'::jsonb),
        'balances', jsonb_build_object(
          'personal', coalesce(sum(p.delta) FILTER (WHERE p.team_id IS NULL),0),
          'team', coalesce(sum(p.delta) FILTER (WHERE p.team_id=s.team_id),0)))
      INTO wallet
      FROM wechat_acceptance.subject s
      LEFT JOIN wechat_acceptance.points p ON p.user_id=s.user_id
      WHERE s.user_id=profile.user_id
      GROUP BY s.user_id;
    END IF;
    SELECT jsonb_build_object(
      'spentPoints', coalesce(sum((r.detail->>'deductedPoints')::bigint),0),
      'spentAmountCny', coalesce(sum((r.detail->>'deductedAmountCny')::numeric),0)::numeric(24,3)::text)
    INTO consumption
    FROM public.consumption_billing_record r
    WHERE r.user_id=profile.user_id AND r.detail->>'settlementStatus'='APPLIED';
    items := items || jsonb_build_array(jsonb_build_object(
      'userId', profile.user_id, 'registeredAt', profile.created_at, 'phone', NULL,
      'entitlements', NULL, 'balances', NULL) || coalesce(wallet,'{}'::jsonb) || consumption);
  END LOOP;
  RETURN items;
END $$;

CREATE FUNCTION public.account_management_local_referrals(owner uuid, page_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE items jsonb;
BEGIN
  IF page_offset IS NULL OR page_offset NOT BETWEEN 0 AND 1000000 THEN
    RAISE EXCEPTION 'ACCOUNT_INPUT_INVALID';
  END IF;
  IF to_regclass('wechat_acceptance.referral') IS NULL THEN
    RETURN jsonb_build_object('items','[]'::jsonb,'hasMore',false);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('userId',r.referred_user_id,'displayName',r.display_name,
    'registeredAt',r.registered_at,'rewardPoints',r.reward_points)
    ORDER BY r.registered_at DESC, r.referred_user_id),'[]'::jsonb) INTO items
  FROM (
    SELECT r.referred_user_id,r.registered_at,r.reward_points,a.display_name
    FROM wechat_acceptance.referral r JOIN public.product_user_account a ON a.user_id=r.referred_user_id
    WHERE r.referrer_id=owner ORDER BY r.registered_at DESC,r.referred_user_id
    OFFSET page_offset LIMIT 51
  ) r;
  RETURN jsonb_build_object('hasMore',jsonb_array_length(items)>50,
    'items',CASE WHEN jsonb_array_length(items)>50 THEN items - 50 ELSE items END);
END $$;

ALTER FUNCTION public.account_management_summaries(uuid[],boolean) OWNER TO yhcpower_app;
ALTER FUNCTION public.account_management_local_referrals(uuid,integer) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.account_management_summaries(uuid[],boolean), public.account_management_local_referrals(uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.account_management_summaries(uuid[],boolean), public.account_management_local_referrals(uuid,integer) TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000106_account_management_summary');
COMMIT;
