BEGIN;

ALTER TABLE catalog_release DROP CONSTRAINT catalog_release_schema_version_check;
ALTER TABLE catalog_release ADD CONSTRAINT catalog_release_schema_version_check
  CHECK (schema_version IN ('1.0.0', '2.0.0', '3.0.0'));

CREATE TABLE region_price_area_binding_v2 (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  region_object_id uuid NULL REFERENCES catalog_object(object_id),
  grid_area_object_id uuid NULL REFERENCES catalog_object(object_id),
  price_area_object_id uuid NOT NULL REFERENCES catalog_object(object_id),
  coverage_type text NOT NULL CHECK (coverage_type IN ('PROVINCE_DEFAULT', 'COMBINATION')),
  is_default boolean NOT NULL,
  CONSTRAINT price_area_binding_v2_source_ck CHECK (region_object_id IS NOT NULL AND grid_area_object_id IS NULL),
  CONSTRAINT price_area_binding_v2_default_ck CHECK (
    (coverage_type='PROVINCE_DEFAULT' AND region_object_id IS NOT NULL AND is_default)
    OR (coverage_type='COMBINATION' AND NOT is_default)
  )
);
CREATE INDEX price_area_binding_v2_region_idx ON region_price_area_binding_v2(region_object_id, coverage_type);
CREATE INDEX price_area_binding_v2_area_idx ON region_price_area_binding_v2(price_area_object_id);
CREATE TRIGGER price_area_binding_v2_category_trigger
  BEFORE INSERT OR UPDATE OF release_id ON region_price_area_binding_v2
  FOR EACH ROW EXECUTE FUNCTION geo_grid_assert_release_category('REGION_PRICE_AREA_BINDING');
CREATE TRIGGER price_area_binding_v2_payload_guard_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON region_price_area_binding_v2
  FOR EACH ROW EXECUTE FUNCTION geo_grid_payload_guard();

CREATE TABLE tou_plan_v3 (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  price_area_object_id uuid NOT NULL REFERENCES catalog_object(object_id),
  price_area_release_id uuid NOT NULL REFERENCES price_area(release_id),
  display_name text NOT NULL,
  applicable_cities text[] NOT NULL,
  applicable_user_categories text[] NOT NULL,
  applicable_user_types text[] NOT NULL
);
CREATE INDEX tou_plan_v3_area_idx ON tou_plan_v3(price_area_object_id);
CREATE TABLE tou_period_v3 (
  release_id uuid NOT NULL REFERENCES tou_plan_v3(release_id),
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  day_type_code text NOT NULL,
  start_minute integer NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute integer NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  tier_code text NOT NULL CHECK (tier_code IN ('SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY')),
  period_order integer NOT NULL CHECK (period_order > 0),
  PRIMARY KEY(release_id, period_order),
  CHECK (start_minute < end_minute)
);

CREATE TABLE proxy_tariff_v3 (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  price_area_object_id uuid NOT NULL REFERENCES catalog_object(object_id),
  price_area_release_id uuid NOT NULL REFERENCES price_area(release_id),
  city text NULL,
  grid_zone text NULL,
  user_category text NULL,
  user_type text NULL,
  voltage_level text NULL,
  billing_mode text NULL,
  capacity_band text NULL,
  billing_period text NULL CHECK (billing_period IS NULL OR billing_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  tou_plan_release_id uuid NULL REFERENCES catalog_release(release_id),
  currency text NOT NULL CHECK (currency='CNY'),
  energy_unit text NOT NULL CHECK (energy_unit='CNY/kWh'),
  tax_included boolean NOT NULL,
  capacity_price_cny_per_kva_month numeric NULL,
  demand_price_cny_per_kw_month numeric NULL,
  price_component text NULL,
  data_status text NULL,
  source_level text NULL,
  source_name text NULL,
  source_url text NULL,
  publish_date text NULL,
  collect_date text NULL
);
CREATE INDEX proxy_tariff_v3_area_period_idx ON proxy_tariff_v3(price_area_object_id, billing_period);
CREATE TABLE proxy_tariff_rate_v3 (
  release_id uuid NOT NULL REFERENCES proxy_tariff_v3(release_id),
  tier_code text NOT NULL CHECK (tier_code IN ('SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY')),
  energy_price numeric NOT NULL CHECK (energy_price >= 0),
  PRIMARY KEY(release_id, tier_code)
);
CREATE TABLE proxy_tariff_component_v3 (
  release_id uuid NOT NULL REFERENCES proxy_tariff_v3(release_id),
  component_code text NOT NULL,
  energy_price numeric NOT NULL,
  PRIMARY KEY(release_id, component_code)
);

CREATE OR REPLACE FUNCTION geo_grid_release_payload_required()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE release_category text; payload_exists boolean;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code INTO release_category FROM catalog_object WHERE object_id=NEW.object_id;
  payload_exists := CASE release_category
    WHEN 'ADMIN_REGION' THEN EXISTS (SELECT 1 FROM admin_region WHERE release_id=NEW.release_id)
    WHEN 'REGION_DEFAULT_PATH' THEN EXISTS (SELECT 1 FROM region_default_path WHERE release_id=NEW.release_id)
    WHEN 'GRID_AREA' THEN EXISTS (SELECT 1 FROM grid_area WHERE release_id=NEW.release_id)
    WHEN 'REGION_GRID_BINDING' THEN EXISTS (SELECT 1 FROM region_grid_binding WHERE release_id=NEW.release_id)
    WHEN 'PRICE_AREA' THEN EXISTS (SELECT 1 FROM price_area WHERE release_id=NEW.release_id)
    WHEN 'REGION_PRICE_AREA_BINDING' THEN
      CASE WHEN NEW.schema_version='2.0.0'
        THEN EXISTS (SELECT 1 FROM region_price_area_binding_v2 WHERE release_id=NEW.release_id)
        ELSE EXISTS (SELECT 1 FROM region_price_area_binding WHERE release_id=NEW.release_id) END
    WHEN 'REGION_RESOURCE_BINDING' THEN EXISTS (SELECT 1 FROM region_resource_binding WHERE release_id=NEW.release_id)
    ELSE true
  END;
  IF NOT payload_exists THEN RAISE EXCEPTION USING MESSAGE='GEO_GRID_PAYLOAD_REQUIRED'; END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION actual_price_area_publish_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE category text; area_object uuid; area_release uuid; source_object uuid;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code INTO category FROM catalog_object WHERE object_id=NEW.object_id;
  IF category='REGION_PRICE_AREA_BINDING' AND NEW.schema_version='2.0.0' THEN
    SELECT price_area_object_id,region_object_id
      INTO area_object,source_object
      FROM region_price_area_binding_v2 WHERE release_id=NEW.release_id;
    IF area_object IS NULL OR NOT EXISTS (
      SELECT 1 FROM catalog_object co JOIN catalog_release cr USING(object_id)
      WHERE co.object_id=area_object AND co.category_code='PRICE_AREA' AND cr.status='PUBLISHED'
        AND co.scope_type=(SELECT scope_type FROM catalog_object WHERE object_id=NEW.object_id)
        AND co.owner_oem_id IS NOT DISTINCT FROM (SELECT owner_oem_id FROM catalog_object WHERE object_id=NEW.object_id)
    ) THEN RAISE EXCEPTION USING MESSAGE='PRICE_AREA_REFERENCE_NOT_PUBLISHED'; END IF;
    IF source_object IS NULL OR NOT EXISTS (
      SELECT 1 FROM catalog_object co JOIN catalog_release cr USING(object_id)
      WHERE co.object_id=source_object AND co.category_code='ADMIN_REGION' AND cr.status='PUBLISHED'
        AND co.scope_type=(SELECT scope_type FROM catalog_object WHERE object_id=NEW.object_id)
        AND co.owner_oem_id IS NOT DISTINCT FROM (SELECT owner_oem_id FROM catalog_object WHERE object_id=NEW.object_id)
    ) THEN RAISE EXCEPTION USING MESSAGE='PRICE_AREA_SOURCE_NOT_PUBLISHED'; END IF;
    IF EXISTS (SELECT 1 FROM region_price_area_binding_v2 b JOIN admin_region a ON a.release_id=(
      SELECT cr.release_id FROM catalog_release cr WHERE cr.object_id=b.region_object_id AND cr.status='PUBLISHED' ORDER BY cr.version DESC LIMIT 1
    ) WHERE b.release_id=NEW.release_id AND b.coverage_type='PROVINCE_DEFAULT' AND a.region_level<>'PROVINCE')
    THEN RAISE EXCEPTION USING MESSAGE='PROVINCE_DEFAULT_REQUIRES_PROVINCE'; END IF;
    RETURN NEW;
  END IF;
  IF category IN ('TOU_PLAN','PROXY_TARIFF') AND NEW.schema_version='3.0.0' THEN
    IF category='TOU_PLAN' THEN
      SELECT price_area_object_id,price_area_release_id INTO area_object,area_release FROM tou_plan_v3 WHERE release_id=NEW.release_id;
    ELSE
      SELECT price_area_object_id,price_area_release_id INTO area_object,area_release FROM proxy_tariff_v3 WHERE release_id=NEW.release_id;
    END IF;
    IF area_object IS NULL OR NOT EXISTS (
      SELECT 1 FROM catalog_release ar JOIN catalog_object ao ON ao.object_id=ar.object_id
      WHERE ar.release_id=area_release AND ar.object_id=area_object AND ar.status='PUBLISHED'
        AND ao.category_code='PRICE_AREA'
        AND ao.scope_type=(SELECT scope_type FROM catalog_object WHERE object_id=NEW.object_id)
        AND ao.owner_oem_id IS NOT DISTINCT FROM (SELECT owner_oem_id FROM catalog_object WHERE object_id=NEW.object_id)
    ) THEN RAISE EXCEPTION USING MESSAGE='PRICE_AREA_REFERENCE_NOT_PUBLISHED'; END IF;
    IF category='TOU_PLAN' AND NOT EXISTS (SELECT 1 FROM tou_plan_v3 WHERE release_id=NEW.release_id)
    THEN RAISE EXCEPTION USING MESSAGE='TOU_PLAN_V3_PAYLOAD_REQUIRED'; END IF;
    IF category='PROXY_TARIFF' AND NOT EXISTS (SELECT 1 FROM proxy_tariff_v3 WHERE release_id=NEW.release_id)
    THEN RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_V3_PAYLOAD_REQUIRED'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER actual_price_area_publish_guard_trigger
  AFTER UPDATE OF status ON catalog_release
  FOR EACH ROW EXECUTE FUNCTION actual_price_area_publish_guard();

INSERT INTO schema_migration(version) VALUES ('000011_actual_price_area');
COMMIT;
