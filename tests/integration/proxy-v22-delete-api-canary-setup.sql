-- Development-only disposable rows for testing the real DELETE API.
-- Exact IDs and 2099-01 period make cleanup deterministic if the API fails.
BEGIN;
DO $$
DECLARE template_id uuid; target_object_id uuid := 'f0f0f0f0-0000-4000-8000-000000000001';
  formal_id uuid := 'f0f0f0f0-0000-4000-8000-000000000002';
  draft_id uuid := 'f0f0f0f0-0000-4000-8000-000000000003';
BEGIN
  IF EXISTS (SELECT 1 FROM public.catalog_object object WHERE object.object_id=target_object_id)
    OR EXISTS (SELECT 1 FROM public.catalog_release WHERE release_id IN (formal_id,draft_id))
  THEN RAISE EXCEPTION 'V22 delete canary IDs already exist'; END IF;
  SELECT release_id INTO template_id FROM public.proxy_tariff_v22_detail
    JOIN public.catalog_release USING(release_id)
    WHERE status='PUBLISHED' ORDER BY release_id LIMIT 1;
  IF template_id IS NULL THEN RAISE EXCEPTION 'V22 source not found'; END IF;
  INSERT INTO public.catalog_object(object_id,category_code,scope_type,owner_oem_id,created_at,created_by)
    SELECT target_object_id,category_code,scope_type,owner_oem_id,now(),created_by
    FROM public.catalog_object WHERE object_id=(SELECT object_id FROM public.catalog_release WHERE release_id=template_id);
  INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,valid_to,
    created_at,created_by,published_at,published_by,schema_version)
    SELECT formal_id,target_object_id,1,'DRAFT','2098-12-31 16:00:00+00'::timestamptz,
      '2099-01-31 16:00:00+00'::timestamptz,now(),created_by,NULL,NULL,schema_version
    FROM public.catalog_release WHERE release_id=template_id;
  INSERT INTO public.catalog_release(release_id,object_id,version,status,valid_from,valid_to,
    created_at,created_by,published_at,published_by,schema_version)
    SELECT draft_id,target_object_id,2,'DRAFT','2098-12-31 16:00:00+00'::timestamptz,
      '2099-01-31 16:00:00+00'::timestamptz,now(),created_by,NULL,NULL,schema_version
    FROM public.catalog_release WHERE release_id=template_id;
  INSERT INTO public.proxy_tariff_v3
    SELECT formal_id,price_area_object_id,price_area_release_id,city,grid_zone,user_category,user_type,
      voltage_level,billing_mode,capacity_band,'2099-01',tou_plan_release_id,currency,energy_unit,
      tax_included,capacity_price_cny_per_kva_month,demand_price_cny_per_kw_month,price_component,
      data_status,source_level,source_name,source_url,publish_date,collect_date,pending_component_codes
    FROM public.proxy_tariff_v3 WHERE release_id=template_id;
  INSERT INTO public.proxy_tariff_v3
    SELECT draft_id,price_area_object_id,price_area_release_id,city,grid_zone,user_category,user_type,
      voltage_level,billing_mode,capacity_band,'2099-01',tou_plan_release_id,currency,energy_unit,
      tax_included,capacity_price_cny_per_kva_month,demand_price_cny_per_kw_month,price_component,
      data_status,source_level,source_name,source_url,publish_date,collect_date,pending_component_codes
    FROM public.proxy_tariff_v3 WHERE release_id=template_id;
  INSERT INTO public.proxy_tariff_rate_v3
    SELECT formal_id,tier_code,energy_price FROM public.proxy_tariff_rate_v3 WHERE release_id=template_id;
  INSERT INTO public.proxy_tariff_rate_v3
    SELECT draft_id,tier_code,energy_price FROM public.proxy_tariff_rate_v3 WHERE release_id=template_id;
  INSERT INTO public.proxy_tariff_component_v3
    SELECT formal_id,component_code,energy_price FROM public.proxy_tariff_component_v3 WHERE release_id=template_id;
  INSERT INTO public.proxy_tariff_component_v3
    SELECT draft_id,component_code,energy_price FROM public.proxy_tariff_component_v3 WHERE release_id=template_id;
  INSERT INTO public.proxy_tariff_v22_detail
    SELECT formal_id,source_price_area_name,province_code,agency_price_cny_kwh,
      pending_agency_price_text,other_area_month_category_text,workbook_sha256,sheet_row,
      'DEV_DELETE_CANARY_2099-01',NULL,draft_revision
    FROM public.proxy_tariff_v22_detail WHERE release_id=template_id;
  INSERT INTO public.proxy_tariff_v22_detail
    SELECT draft_id,source_price_area_name,province_code,agency_price_cny_kwh,
      pending_agency_price_text,other_area_month_category_text,workbook_sha256,sheet_row,
      'DEV_DELETE_CANARY_2099-01',formal_id,1
    FROM public.proxy_tariff_v22_detail WHERE release_id=template_id;
  INSERT INTO public.catalog_release_source
    (source_id,release_id,source_type_code,locator,source_version,sha256)
    SELECT pg_catalog.gen_random_uuid(),formal_id,source_type_code,
      'DEV_DELETE_CANARY_2099-01',source_version,sha256
    FROM public.catalog_release_source WHERE release_id=template_id;
  UPDATE public.catalog_release SET status='PUBLISHED',published_at=now(),
    published_by='00000000-0000-4000-8000-000000000009'::uuid
    WHERE release_id=formal_id;
END;
$$;
COMMIT;
