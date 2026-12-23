-- Append to migration 000018 with its COMMIT replaced by this script.
-- Every data and DDL change is rolled back, including the successful delete.
SET ROLE yhcpower_runtime;
DO $$
DECLARE
  target_id uuid;
  target_price_area uuid;
  target_month text;
  target_category text;
  target_type text;
  target_mode text;
  target_voltage text;
  target_tax boolean;
  selection jsonb;
  result jsonb;
  related_draft_id uuid;
BEGIN
  SELECT release.release_id,price.price_area_object_id,price.billing_period,
    price.user_category,price.user_type,price.billing_mode,price.voltage_level,
    price.tax_included
  INTO target_id,target_price_area,target_month,target_category,target_type,
    target_mode,target_voltage,target_tax
  FROM public.catalog_release release
  JOIN public.proxy_tariff_v22_detail detail USING(release_id)
  JOIN public.proxy_tariff_v3 price USING(release_id)
  WHERE release.status='PUBLISHED' ORDER BY release.release_id LIMIT 1;
  IF target_id IS NULL THEN RAISE EXCEPTION 'No V22 release for exact delete test'; END IF;
  selection := public.catalog_proxy_v22_delete_preview(target_id);
  IF selection->>'v22Only' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Selected V22 key contains mixed history: %',selection;
  END IF;

  BEGIN
    INSERT INTO public.catalog_proxy_v22_delete_ticket(transaction_id,release_id,object_id)
      VALUES (pg_catalog.txid_current(),target_id,
        (SELECT object_id FROM public.catalog_release WHERE release_id=target_id));
    RAISE EXCEPTION 'runtime could forge delete ticket';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: runtime cannot forge a delete ticket';
  END;

  CREATE TEMP TABLE catalog_proxy_v22_delete_ticket (
    transaction_id bigint, release_id uuid, object_id uuid);
  INSERT INTO pg_temp.catalog_proxy_v22_delete_ticket VALUES
    (pg_catalog.txid_current(),target_id,
      (SELECT object_id FROM public.catalog_release WHERE release_id=target_id));
  BEGIN
    DELETE FROM public.proxy_tariff_v3 WHERE release_id=target_id;
    RAISE EXCEPTION 'temporary ticket bypassed direct delete guard';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'PUBLISHED_RELEASE_IMMUTABLE' THEN RAISE; END IF;
    RAISE NOTICE 'PASS: temporary ticket cannot authorize direct deletion';
  END;

  BEGIN
    PERFORM public.catalog_delete_proxy_v22_exact(target_id,'stale fingerprint',
      '00000000-0000-4000-8000-000000000001'::uuid);
    RAISE EXCEPTION 'stale fingerprint was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'CATALOG_DELETE_SELECTION_CHANGED' THEN RAISE; END IF;
    RAISE NOTICE 'PASS: stale confirmation is rejected';
  END;

  -- A same-object release without V22 detail is not silently swept into
  -- a V22 deletion even if it shares the published business key.
  BEGIN
    INSERT INTO public.catalog_release
      (release_id,object_id,version,status,valid_from,valid_to,created_at,
       created_by,published_at,published_by,schema_version)
    SELECT pg_catalog.gen_random_uuid(),object_id,
      (SELECT max(version)+1 FROM public.catalog_release WHERE object_id=base.object_id),
      'DRAFT',valid_from,valid_to,now(),created_by,NULL,NULL,schema_version
    FROM public.catalog_release base WHERE base.release_id=target_id;
    selection := public.catalog_proxy_v22_delete_preview(target_id);
    IF selection->>'v22Only' IS DISTINCT FROM 'false' THEN
      RAISE EXCEPTION 'mixed V22 history was not detected';
    END IF;
    PERFORM public.catalog_delete_proxy_v22_exact(target_id,selection->>'fingerprint',
      '00000000-0000-4000-8000-000000000001'::uuid);
    RAISE EXCEPTION 'mixed V22 history was deleted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'CATALOG_DELETE_MIXED_HISTORY' THEN RAISE; END IF;
    RAISE NOTICE 'PASS: non-V22 sibling release cannot be swept into deletion';
  END;
  selection := public.catalog_proxy_v22_delete_preview(target_id);

  -- A related V22 draft may already point at a different billing month.
  -- It must be visible in the exact confirmation set, then deleted together.
  related_draft_id := pg_catalog.gen_random_uuid();
  INSERT INTO public.catalog_release
    (release_id,object_id,version,status,valid_from,valid_to,created_at,
     created_by,published_at,published_by,schema_version)
  SELECT related_draft_id,object_id,
    (SELECT max(version)+1 FROM public.catalog_release WHERE object_id=base.object_id),
    'DRAFT',valid_from,valid_to,now(),created_by,NULL,NULL,schema_version
  FROM public.catalog_release base WHERE base.release_id=target_id;
  INSERT INTO public.proxy_tariff_v3
    SELECT related_draft_id,price_area_object_id,price_area_release_id,city,grid_zone,
      user_category,user_type,voltage_level,billing_mode,capacity_band,'2027-12',
      tou_plan_release_id,currency,energy_unit,tax_included,
      capacity_price_cny_per_kva_month,demand_price_cny_per_kw_month,
      price_component,data_status,source_level,source_name,source_url,
      publish_date,collect_date,pending_component_codes
    FROM public.proxy_tariff_v3 WHERE release_id=target_id;
  INSERT INTO public.proxy_tariff_v22_detail
    (release_id,source_price_area_name,province_code,agency_price_cny_kwh,
     pending_agency_price_text,other_area_month_category_text,workbook_sha256,
     sheet_row,source_locator,base_release_id,draft_revision)
  SELECT related_draft_id,source_price_area_name,province_code,agency_price_cny_kwh,
    pending_agency_price_text,other_area_month_category_text,workbook_sha256,
    (SELECT max(sheet_row)+1 FROM public.proxy_tariff_v22_detail),
    source_locator,target_id,1
  FROM public.proxy_tariff_v22_detail WHERE release_id=target_id;
  selection := public.catalog_proxy_v22_delete_preview(target_id);
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(selection->'rows') AS item(row)
    WHERE item.row->>'releaseId'=related_draft_id::text
      AND item.row->>'billingPeriod'='2027-12') THEN
    RAISE EXCEPTION 'related cross-month V22 draft absent from confirmation preview';
  END IF;

  result := public.catalog_delete_proxy_v22_exact(target_id,selection->>'fingerprint',
    '00000000-0000-4000-8000-000000000001'::uuid);
  IF result->>'status' <> 'DELETED' THEN RAISE EXCEPTION 'Exact delete did not return DELETED'; END IF;
  IF EXISTS (SELECT 1 FROM public.catalog_release WHERE release_id=related_draft_id) THEN
    RAISE EXCEPTION 'related cross-month V22 draft was not deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM public.catalog_release release
    JOIN public.proxy_tariff_v3 price USING(release_id)
    WHERE release.status='PUBLISHED'
      AND price.price_area_object_id=target_price_area
      AND price.billing_period=target_month
      AND price.user_category IS NOT DISTINCT FROM target_category
      AND price.user_type IS NOT DISTINCT FROM target_type
      AND price.billing_mode IS NOT DISTINCT FROM target_mode
      AND price.voltage_level IS NOT DISTINCT FROM target_voltage
      AND price.tax_included=target_tax) THEN
    RAISE EXCEPTION 'old formal value revived after exact deletion';
  END IF;
  RAISE NOTICE 'PASS: exact deletion removes all selected formal values with no fallback';
END;
$$;
RESET ROLE;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.catalog_proxy_v22_delete_audit
    WHERE deleted_by='00000000-0000-4000-8000-000000000001'::uuid) THEN
    RAISE EXCEPTION 'exact delete audit was not written';
  END IF;
  RAISE NOTICE 'PASS: identity-only deletion audit was written';
END;
$$;
ROLLBACK;
