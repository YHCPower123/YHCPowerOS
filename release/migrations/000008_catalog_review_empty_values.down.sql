BEGIN;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM tou_plan_v2 tp
    WHERE cardinality(tp.applicable_cities)=0 OR cardinality(tp.applicable_user_categories)=0 OR cardinality(tp.applicable_user_types)=0
      OR NOT EXISTS (SELECT 1 FROM tou_period_v2 p WHERE p.release_id=tp.release_id)
  ) THEN RAISE EXCEPTION USING MESSAGE='CATALOG_REVIEW_EMPTY_VALUES_IN_USE'; END IF;
END;
$$;

ALTER TABLE tou_plan_v2 ADD CONSTRAINT tou_plan_v2_applicable_cities_check CHECK (cardinality(applicable_cities) > 0);
ALTER TABLE tou_plan_v2 ADD CONSTRAINT tou_plan_v2_applicable_user_categories_check CHECK (cardinality(applicable_user_categories) > 0);
ALTER TABLE tou_plan_v2 ADD CONSTRAINT tou_plan_v2_applicable_user_types_check CHECK (cardinality(applicable_user_types) > 0);

CREATE OR REPLACE FUNCTION catalog_v2_publish_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE category text; schema_version text;
BEGIN
  SELECT co.category_code INTO category FROM catalog_object co WHERE co.object_id=NEW.object_id;
  schema_version := NEW.schema_version;
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' OR schema_version <> '2.0.0' THEN RETURN NEW; END IF;
  IF category='TOU_PLAN' THEN
    IF NOT EXISTS (SELECT 1 FROM tou_plan_v2 WHERE release_id=NEW.release_id) OR NOT EXISTS (SELECT 1 FROM tou_period_v2 WHERE release_id=NEW.release_id) THEN RAISE EXCEPTION USING MESSAGE='TOU_PLAN_V2_PAYLOAD_REQUIRED'; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM tou_plan_v2 tp JOIN catalog_release rr ON rr.release_id=tp.region_release_id AND rr.status='PUBLISHED'
      JOIN catalog_object ro ON ro.object_id=rr.object_id AND ro.category_code='ADMIN_REGION'
      WHERE tp.release_id=NEW.release_id AND ro.scope_type=(SELECT scope_type FROM catalog_object WHERE object_id=NEW.object_id) AND ro.owner_oem_id IS NOT DISTINCT FROM (SELECT owner_oem_id FROM catalog_object WHERE object_id=NEW.object_id)
    ) THEN RAISE EXCEPTION USING MESSAGE='TOU_PLAN_V2_REGION_REFERENCE_INVALID'; END IF;
  ELSIF category='PROXY_TARIFF' THEN
    IF NOT EXISTS (SELECT 1 FROM proxy_tariff_v2 WHERE release_id=NEW.release_id) THEN RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_V2_PAYLOAD_REQUIRED'; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM proxy_tariff_v2 pt JOIN catalog_release rr ON rr.release_id=pt.region_release_id AND rr.status='PUBLISHED'
      JOIN catalog_object ro ON ro.object_id=rr.object_id AND ro.category_code='ADMIN_REGION'
      WHERE pt.release_id=NEW.release_id AND ro.scope_type=(SELECT scope_type FROM catalog_object WHERE object_id=NEW.object_id) AND ro.owner_oem_id IS NOT DISTINCT FROM (SELECT owner_oem_id FROM catalog_object WHERE object_id=NEW.object_id)
    ) THEN RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_V2_REGION_REFERENCE_INVALID'; END IF;
    IF EXISTS (SELECT 1 FROM proxy_tariff_v2 pt WHERE pt.release_id=NEW.release_id AND pt.grid_area_release_id IS NOT NULL) AND NOT EXISTS (
      SELECT 1 FROM proxy_tariff_v2 pt JOIN catalog_release gr ON gr.release_id=pt.grid_area_release_id AND gr.status='PUBLISHED'
      JOIN catalog_object go ON go.object_id=gr.object_id AND go.category_code='GRID_AREA'
      WHERE pt.release_id=NEW.release_id AND go.scope_type=(SELECT scope_type FROM catalog_object WHERE object_id=NEW.object_id) AND go.owner_oem_id IS NOT DISTINCT FROM (SELECT owner_oem_id FROM catalog_object WHERE object_id=NEW.object_id)
    ) THEN RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_V2_GRID_REFERENCE_INVALID'; END IF;
    IF EXISTS (SELECT 1 FROM proxy_tariff_v2 pt WHERE pt.release_id=NEW.release_id AND pt.tou_plan_release_id IS NOT NULL) AND NOT EXISTS (
      SELECT 1 FROM proxy_tariff_v2 pt JOIN tou_plan_v2 tp ON tp.release_id=pt.tou_plan_release_id AND tp.region_release_id=pt.region_release_id AND tp.grid_area_release_id IS NOT DISTINCT FROM pt.grid_area_release_id
      JOIN catalog_release tr ON tr.release_id=tp.release_id AND tr.status='PUBLISHED'
      JOIN catalog_object top ON top.object_id=tr.object_id AND top.category_code='TOU_PLAN'
      WHERE pt.release_id=NEW.release_id AND top.scope_type=(SELECT scope_type FROM catalog_object WHERE object_id=NEW.object_id) AND top.owner_oem_id IS NOT DISTINCT FROM (SELECT owner_oem_id FROM catalog_object WHERE object_id=NEW.object_id)
    ) THEN RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_V2_TOU_REFERENCE_INVALID'; END IF;
  END IF;
  RETURN NEW;
END;
$$;

DELETE FROM schema_migration WHERE version='000008_catalog_review_empty_values';
COMMIT;
