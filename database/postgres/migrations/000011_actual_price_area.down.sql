BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM region_price_area_binding_v2)
    OR EXISTS (SELECT 1 FROM tou_plan_v3)
    OR EXISTS (SELECT 1 FROM proxy_tariff_v3)
    OR EXISTS (SELECT 1 FROM catalog_release WHERE schema_version='3.0.0')
    OR EXISTS (
      SELECT 1 FROM catalog_release cr JOIN catalog_object co USING(object_id)
      WHERE cr.schema_version='2.0.0' AND co.category_code='REGION_PRICE_AREA_BINDING'
    )
  THEN
    RAISE EXCEPTION USING MESSAGE='ACTUAL_PRICE_AREA_DOWN_REQUIRES_EMPTY_NEW_CATALOG';
  END IF;
END;
$$;

DROP TRIGGER actual_price_area_publish_guard_trigger ON catalog_release;
DROP FUNCTION actual_price_area_publish_guard();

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
    WHEN 'REGION_PRICE_AREA_BINDING' THEN EXISTS (SELECT 1 FROM region_price_area_binding WHERE release_id=NEW.release_id)
    WHEN 'REGION_RESOURCE_BINDING' THEN EXISTS (SELECT 1 FROM region_resource_binding WHERE release_id=NEW.release_id)
    ELSE true
  END;
  IF NOT payload_exists THEN RAISE EXCEPTION USING MESSAGE='GEO_GRID_PAYLOAD_REQUIRED'; END IF;
  RETURN NEW;
END;
$$;

DROP TABLE proxy_tariff_component_v3;
DROP TABLE proxy_tariff_rate_v3;
DROP TABLE proxy_tariff_v3;
DROP TABLE tou_period_v3;
DROP TABLE tou_plan_v3;
DROP TABLE region_price_area_binding_v2;

ALTER TABLE catalog_release DROP CONSTRAINT catalog_release_schema_version_check;
ALTER TABLE catalog_release ADD CONSTRAINT catalog_release_schema_version_check
  CHECK (schema_version IN ('1.0.0', '2.0.0'));

DELETE FROM schema_migration WHERE version='000011_actual_price_area';
COMMIT;
