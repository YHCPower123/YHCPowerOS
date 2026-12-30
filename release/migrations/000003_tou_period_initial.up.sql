BEGIN;

CREATE TABLE tou_plan (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  region_release_id uuid NOT NULL REFERENCES admin_region(release_id),
  grid_area_release_id uuid NULL REFERENCES grid_area(release_id),
  display_name text NOT NULL CHECK (btrim(display_name) <> ''),
  user_category_code text NOT NULL CHECK (user_category_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  voltage_level_code text NOT NULL CHECK (voltage_level_code ~ '^[A-Z][A-Z0-9_]{1,63}$')
);

CREATE TABLE tou_period (
  release_id uuid NOT NULL REFERENCES tou_plan(release_id) ON DELETE CASCADE,
  month smallint NOT NULL CHECK (month BETWEEN 1 AND 12),
  day_type_code text NOT NULL CHECK (day_type_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  start_minute smallint NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute smallint NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  tier_code text NOT NULL CHECK (tier_code IN ('SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY')),
  period_order integer NOT NULL CHECK (period_order >= 1),
  PRIMARY KEY (release_id, period_order),
  UNIQUE (release_id, month, day_type_code, start_minute, end_minute),
  CHECK (start_minute < end_minute)
);

CREATE FUNCTION tou_period_payload_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_release uuid := COALESCE(NEW.release_id, OLD.release_id); current_status text;
BEGIN
  SELECT status INTO current_status FROM catalog_release WHERE release_id = current_release;
  IF current_status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION USING MESSAGE = 'PUBLISHED_RELEASE_IMMUTABLE'; END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE FUNCTION tou_plan_assert_category() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actual text;
BEGIN
  SELECT co.category_code INTO actual FROM catalog_release cr JOIN catalog_object co ON co.object_id=cr.object_id WHERE cr.release_id=NEW.release_id;
  IF actual IS DISTINCT FROM 'TOU_PLAN' THEN RAISE EXCEPTION USING MESSAGE='TOU_PLAN_CATEGORY_MISMATCH'; END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION tou_period_assert_no_overlap() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM tou_period p WHERE p.release_id=NEW.release_id AND p.month=NEW.month AND p.day_type_code=NEW.day_type_code AND p.period_order<>NEW.period_order AND int4range(p.start_minute,p.end_minute,'[)') && int4range(NEW.start_minute,NEW.end_minute,'[)')) THEN
    RAISE EXCEPTION USING MESSAGE='TOU_PERIOD_OVERLAP';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION tou_plan_publish_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE category text; region_status text; grid_status text;
BEGIN
  SELECT co.category_code INTO category FROM catalog_object co WHERE co.object_id=NEW.object_id;
  IF category <> 'TOU_PLAN' OR OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM tou_plan WHERE release_id=NEW.release_id) OR NOT EXISTS (SELECT 1 FROM tou_period WHERE release_id=NEW.release_id) THEN RAISE EXCEPTION USING MESSAGE='TOU_PLAN_PAYLOAD_REQUIRED'; END IF;
  IF EXISTS (
    SELECT 1 FROM tou_period left_period
    JOIN tou_period right_period
      ON right_period.release_id=left_period.release_id
     AND right_period.month=left_period.month
     AND right_period.day_type_code=left_period.day_type_code
     AND right_period.period_order>left_period.period_order
    WHERE left_period.release_id=NEW.release_id
      AND int4range(left_period.start_minute,left_period.end_minute,'[)') && int4range(right_period.start_minute,right_period.end_minute,'[)')
  ) THEN RAISE EXCEPTION USING MESSAGE='TOU_PERIOD_OVERLAP'; END IF;
  SELECT cr.status INTO region_status FROM tou_plan tp JOIN catalog_release cr ON cr.release_id=tp.region_release_id WHERE tp.release_id=NEW.release_id;
  SELECT cr.status INTO grid_status FROM tou_plan tp LEFT JOIN catalog_release cr ON cr.release_id=tp.grid_area_release_id WHERE tp.release_id=NEW.release_id;
  IF region_status <> 'PUBLISHED' OR grid_status IS NOT NULL AND grid_status <> 'PUBLISHED' THEN RAISE EXCEPTION USING MESSAGE='TOU_REFERENCE_NOT_PUBLISHED'; END IF;
  IF EXISTS (
    SELECT 1 FROM tou_plan tp
    JOIN catalog_object target_object ON target_object.object_id=NEW.object_id
    JOIN catalog_release region_release ON region_release.release_id=tp.region_release_id
    JOIN catalog_object region_object ON region_object.object_id=region_release.object_id
    LEFT JOIN catalog_release grid_release ON grid_release.release_id=tp.grid_area_release_id
    LEFT JOIN catalog_object grid_object ON grid_object.object_id=grid_release.object_id
    WHERE tp.release_id=NEW.release_id AND (
      region_object.scope_type<>target_object.scope_type OR region_object.owner_oem_id IS DISTINCT FROM target_object.owner_oem_id OR
      grid_object.object_id IS NOT NULL AND (grid_object.scope_type<>target_object.scope_type OR grid_object.owner_oem_id IS DISTINCT FROM target_object.owner_oem_id)
    )
  ) THEN RAISE EXCEPTION USING MESSAGE='CATALOG_SCOPE_MISMATCH'; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tou_plan_category_trigger BEFORE INSERT OR UPDATE OF release_id ON tou_plan FOR EACH ROW EXECUTE FUNCTION tou_plan_assert_category();
CREATE TRIGGER tou_plan_payload_guard_trigger BEFORE UPDATE OR DELETE ON tou_plan FOR EACH ROW EXECUTE FUNCTION tou_period_payload_guard();
CREATE TRIGGER tou_period_payload_guard_trigger BEFORE INSERT OR UPDATE OR DELETE ON tou_period FOR EACH ROW EXECUTE FUNCTION tou_period_payload_guard();
CREATE TRIGGER tou_plan_publish_guard_trigger AFTER UPDATE OF status ON catalog_release FOR EACH ROW EXECUTE FUNCTION tou_plan_publish_guard();

INSERT INTO schema_migration(version) VALUES ('000003_tou_period_initial');
COMMIT;
