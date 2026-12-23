-- Disposable database proof for 000017.  The clone and failed publication
-- are always rolled back, including when the guard behaves as expected.
BEGIN;
DO $$
DECLARE
  source_release uuid;
  source_object uuid;
  duplicate_release uuid := gen_random_uuid();
  next_version integer;
BEGIN
  SELECT r.release_id,r.object_id INTO source_release,source_object
  FROM catalog_release r JOIN proxy_tariff_v3 p USING(release_id)
  WHERE r.status='PUBLISHED' AND r.schema_version='3.0.0'
    AND EXISTS (SELECT 1 FROM catalog_release_source s WHERE s.release_id=r.release_id)
  ORDER BY r.release_id LIMIT 1;
  IF source_release IS NULL THEN
    RAISE EXCEPTION 'No published proxy tariff with source was available for guard test';
  END IF;
  SELECT COALESCE(MAX(version),0)+1 INTO next_version
    FROM catalog_release WHERE object_id=source_object;

  INSERT INTO catalog_release
    (release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,
     published_at,published_by,schema_version)
  SELECT duplicate_release,object_id,next_version,'DRAFT',valid_from,valid_to,
    now(),created_by,NULL,NULL,schema_version
  FROM catalog_release WHERE release_id=source_release;
  INSERT INTO catalog_release_source
    (source_id,release_id,source_type_code,locator,source_version,sha256)
  SELECT gen_random_uuid(),duplicate_release,source_type_code,locator,source_version,sha256
  FROM catalog_release_source WHERE release_id=source_release;
  INSERT INTO proxy_tariff_v3
  SELECT duplicate_release,price_area_object_id,price_area_release_id,city,grid_zone,
    user_category,user_type,voltage_level,billing_mode,capacity_band,billing_period,
    tou_plan_release_id,currency,energy_unit,tax_included,
    capacity_price_cny_per_kva_month,demand_price_cny_per_kw_month,price_component,
    data_status,source_level,source_name,source_url,publish_date,collect_date,
    pending_component_codes
  FROM proxy_tariff_v3 WHERE release_id=source_release;

  BEGIN
    UPDATE catalog_release SET status='PUBLISHED',published_at=now(),
      published_by=created_by WHERE release_id=duplicate_release;
    RAISE EXCEPTION '000017 failed: duplicate formal proxy price was published';
  EXCEPTION WHEN unique_violation THEN
    IF SQLERRM <> 'CURRENT_FORMAL_VALUE_CONFLICT' THEN RAISE; END IF;
    RAISE NOTICE 'PASS: duplicate current formal proxy price was rejected';
  END;
END;
$$;
ROLLBACK;
