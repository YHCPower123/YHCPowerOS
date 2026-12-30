BEGIN;

CREATE TABLE proxy_tariff (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  region_release_id uuid NOT NULL REFERENCES admin_region(release_id),
  grid_area_release_id uuid NULL REFERENCES grid_area(release_id),
  user_category_code text NOT NULL CHECK (user_category_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  voltage_level_code text NOT NULL CHECK (voltage_level_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  billing_period text NOT NULL CHECK (billing_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  tou_plan_release_id uuid NOT NULL REFERENCES tou_plan(release_id),
  currency text NOT NULL CHECK (currency='CNY'),
  energy_unit text NOT NULL CHECK (energy_unit='CNY/kWh'),
  tax_included boolean NOT NULL
);

CREATE TABLE proxy_tariff_rate (
  release_id uuid NOT NULL REFERENCES proxy_tariff(release_id) ON DELETE CASCADE,
  tier_code text NOT NULL CHECK (tier_code IN ('SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY')),
  energy_price numeric(18,8) NOT NULL CHECK (energy_price >= 0),
  PRIMARY KEY (release_id, tier_code)
);

CREATE FUNCTION proxy_tariff_payload_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_release uuid := COALESCE(NEW.release_id, OLD.release_id); current_status text;
BEGIN
  SELECT status INTO current_status FROM catalog_release WHERE release_id=current_release;
  IF current_status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE'; END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE FUNCTION proxy_tariff_assert_category() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actual text;
BEGIN
  SELECT co.category_code INTO actual FROM catalog_release cr JOIN catalog_object co ON co.object_id=cr.object_id WHERE cr.release_id=NEW.release_id;
  IF actual IS DISTINCT FROM 'PROXY_TARIFF' THEN RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_CATEGORY_MISMATCH'; END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION proxy_tariff_publish_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE category text; tou_status text;
BEGIN
  SELECT co.category_code INTO category FROM catalog_object co WHERE co.object_id=NEW.object_id;
  IF category <> 'PROXY_TARIFF' OR OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM proxy_tariff WHERE release_id=NEW.release_id) OR NOT EXISTS (SELECT 1 FROM proxy_tariff_rate WHERE release_id=NEW.release_id) THEN RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_PAYLOAD_REQUIRED'; END IF;
  SELECT cr.status INTO tou_status FROM proxy_tariff pt JOIN catalog_release cr ON cr.release_id=pt.tou_plan_release_id WHERE pt.release_id=NEW.release_id;
  IF tou_status <> 'PUBLISHED' THEN RAISE EXCEPTION USING MESSAGE='TOU_REFERENCE_NOT_PUBLISHED'; END IF;
  IF EXISTS (
    SELECT 1 FROM proxy_tariff pt
    JOIN catalog_object target_object ON target_object.object_id=NEW.object_id
    JOIN catalog_release region_release ON region_release.release_id=pt.region_release_id
    JOIN catalog_object region_object ON region_object.object_id=region_release.object_id
    LEFT JOIN catalog_release grid_release ON grid_release.release_id=pt.grid_area_release_id
    LEFT JOIN catalog_object grid_object ON grid_object.object_id=grid_release.object_id
    JOIN catalog_release tou_release ON tou_release.release_id=pt.tou_plan_release_id
    JOIN catalog_object tou_object ON tou_object.object_id=tou_release.object_id
    WHERE pt.release_id=NEW.release_id AND (
      region_object.scope_type<>target_object.scope_type OR region_object.owner_oem_id IS DISTINCT FROM target_object.owner_oem_id OR
      grid_object.object_id IS NOT NULL AND (grid_object.scope_type<>target_object.scope_type OR grid_object.owner_oem_id IS DISTINCT FROM target_object.owner_oem_id) OR
      tou_object.scope_type<>target_object.scope_type OR tou_object.owner_oem_id IS DISTINCT FROM target_object.owner_oem_id
    )
  ) THEN RAISE EXCEPTION USING MESSAGE='CATALOG_SCOPE_MISMATCH'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM tou_period p JOIN proxy_tariff pt ON pt.tou_plan_release_id=p.release_id
    WHERE pt.release_id=NEW.release_id AND p.month=substring(pt.billing_period from 6 for 2)::integer
  ) THEN RAISE EXCEPTION USING MESSAGE='TOU_BILLING_MONTH_UNCOVERED'; END IF;
  IF EXISTS (
    SELECT 1 FROM tou_period p JOIN proxy_tariff pt ON pt.tou_plan_release_id=p.release_id
    WHERE pt.release_id=NEW.release_id AND p.month=substring(pt.billing_period from 6 for 2)::integer
      AND NOT EXISTS (SELECT 1 FROM proxy_tariff_rate r WHERE r.release_id=NEW.release_id AND r.tier_code=p.tier_code)
  ) THEN RAISE EXCEPTION USING MESSAGE='TARIFF_RATE_MISSING'; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER proxy_tariff_category_trigger BEFORE INSERT OR UPDATE OF release_id ON proxy_tariff FOR EACH ROW EXECUTE FUNCTION proxy_tariff_assert_category();
CREATE TRIGGER proxy_tariff_payload_guard_trigger BEFORE UPDATE OR DELETE ON proxy_tariff FOR EACH ROW EXECUTE FUNCTION proxy_tariff_payload_guard();
CREATE TRIGGER proxy_tariff_rate_payload_guard_trigger BEFORE INSERT OR UPDATE OR DELETE ON proxy_tariff_rate FOR EACH ROW EXECUTE FUNCTION proxy_tariff_payload_guard();
CREATE TRIGGER proxy_tariff_publish_guard_trigger AFTER UPDATE OF status ON catalog_release FOR EACH ROW EXECUTE FUNCTION proxy_tariff_publish_guard();

INSERT INTO schema_migration(version) VALUES ('000004_proxy_tariff_initial');
COMMIT;
