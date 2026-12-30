BEGIN;
-- The admin account list shows the editions that were really paid for; before, only the local simulation had any.
CREATE OR REPLACE FUNCTION public.account_management_summaries(ids uuid[], include_local_wallet boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  profile record;
  wallet jsonb;
  held jsonb;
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
    -- What the user has paid for and holds now. A monthly end is given only when nothing lasts longer.
    SELECT jsonb_build_object(
      'phone', (SELECT left(p.phone,3)||'****'||right(p.phone,4) FROM public.staging_wechat_phone p WHERE p.user_id=profile.user_id),
      'entitlements', coalesce(jsonb_agg(e.edition ORDER BY CASE e.edition WHEN 'TEAM' THEN 0 WHEN 'PERSONAL' THEN 1 ELSE 2 END),'[]'::jsonb),
      'entitlementExpiresAt', CASE WHEN bool_and(e.monthly_expires_at IS NOT NULL) THEN max(e.monthly_expires_at) END,
      'addedProjects', (SELECT coalesce(sum(c.projects),0) FROM public.cloud_project_pack c
        WHERE c.owner_user_id=profile.user_id AND c.starts_at<=now() AND c.expires_at>now()))
    INTO held
    FROM public.product_oem_active_entitlement e WHERE e.administrator_id=profile.user_id;
    SELECT jsonb_build_object(
      'spentPoints', coalesce(sum((r.detail->>'deductedPoints')::bigint),0),
      'spentAmountCny', coalesce(sum((r.detail->>'deductedAmountCny')::numeric),0)::numeric(24,3)::text)
    INTO consumption
    FROM public.consumption_billing_record r
    WHERE r.user_id=profile.user_id AND r.detail->>'settlementStatus'='APPLIED';
    items := items || jsonb_build_array(jsonb_build_object(
      'userId', profile.user_id, 'registeredAt', profile.created_at, 'balances', NULL)
      || held || coalesce(wallet,'{}'::jsonb) || consumption);
  END LOOP;
  RETURN items;
END $$;
INSERT INTO public.schema_migration(version) VALUES('000164_account_paid_editions');
COMMIT;
