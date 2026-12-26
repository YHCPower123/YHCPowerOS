BEGIN;

CREATE TABLE admin_region (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  region_code text NOT NULL CHECK (btrim(region_code) <> ''),
  display_name text NOT NULL CHECK (btrim(display_name) <> ''),
  region_level text NOT NULL CHECK (
    region_level IN ('COUNTRY', 'PROVINCE', 'CITY', 'COUNTY')
  ),
  parent_region_release_id uuid NULL REFERENCES catalog_release(release_id),
  active boolean NOT NULL,
  CONSTRAINT admin_region_parent_shape_ck CHECK (
    (region_level = 'COUNTRY' AND parent_region_release_id IS NULL)
    OR (region_level <> 'COUNTRY' AND parent_region_release_id IS NOT NULL)
  )
);

CREATE TABLE region_default_path (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  path_type text NOT NULL CHECK (
    path_type IN ('PROVINCE_TO_DEFAULT_CITY', 'CITY_TO_DEFAULT_COUNTY')
  ),
  source_region_release_id uuid NOT NULL REFERENCES admin_region(release_id),
  target_region_release_id uuid NOT NULL REFERENCES admin_region(release_id),
  CHECK (source_region_release_id <> target_region_release_id)
);

CREATE TABLE grid_area (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  grid_area_code text NOT NULL CHECK (btrim(grid_area_code) <> ''),
  display_name text NOT NULL CHECK (btrim(display_name) <> '')
);

CREATE TABLE region_grid_binding (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  region_release_id uuid NOT NULL REFERENCES admin_region(release_id),
  grid_area_release_id uuid NOT NULL REFERENCES grid_area(release_id),
  is_default boolean NOT NULL
);

CREATE TABLE price_area (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  price_area_code text NOT NULL CHECK (btrim(price_area_code) <> ''),
  display_name text NOT NULL CHECK (btrim(display_name) <> '')
);

CREATE TABLE region_price_area_binding (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  region_release_id uuid NULL REFERENCES admin_region(release_id),
  grid_area_release_id uuid NULL REFERENCES grid_area(release_id),
  price_area_release_id uuid NOT NULL REFERENCES price_area(release_id),
  is_default boolean NOT NULL,
  CHECK ((region_release_id IS NULL) <> (grid_area_release_id IS NULL))
);

CREATE TABLE region_resource_binding (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  region_release_id uuid NOT NULL REFERENCES admin_region(release_id),
  resource_type_code text NOT NULL CHECK (
    resource_type_code ~ '^[A-Z][A-Z0-9_]{1,63}$'
  ),
  target_type text NOT NULL CHECK (
    target_type IN ('REPRESENTATIVE_LOCATION', 'RESOURCE_AREA')
  ),
  locator text NULL,
  resource_area_object_id uuid NULL,
  resource_area_release_id uuid NULL,
  is_default boolean NOT NULL,
  CONSTRAINT region_resource_target_shape_ck CHECK (
    (target_type = 'REPRESENTATIVE_LOCATION'
      AND locator IS NOT NULL AND btrim(locator) <> ''
      AND resource_area_object_id IS NULL
      AND resource_area_release_id IS NULL)
    OR
    (target_type = 'RESOURCE_AREA'
      AND locator IS NULL
      AND resource_area_object_id IS NOT NULL
      AND resource_area_release_id IS NOT NULL)
  )
);

CREATE FUNCTION geo_grid_assert_release_category()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  actual_category text;
BEGIN
  SELECT catalog_object.category_code
  INTO actual_category
  FROM catalog_release
  JOIN catalog_object USING (object_id)
  WHERE catalog_release.release_id = NEW.release_id;

  IF actual_category IS DISTINCT FROM TG_ARGV[0] THEN
    RAISE EXCEPTION USING MESSAGE = 'GEO_GRID_CATEGORY_MISMATCH';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION geo_grid_payload_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_status text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT status INTO parent_status
    FROM catalog_release
    WHERE release_id = OLD.release_id;
    IF parent_status IN ('PUBLISHED', 'INACTIVE') THEN
      RAISE EXCEPTION USING MESSAGE = 'PUBLISHED_RELEASE_IMMUTABLE';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    SELECT status INTO parent_status
    FROM catalog_release
    WHERE release_id = OLD.release_id;
    IF parent_status IN ('PUBLISHED', 'INACTIVE') THEN
      RAISE EXCEPTION USING MESSAGE = 'PUBLISHED_RELEASE_IMMUTABLE';
    END IF;
    RETURN OLD;
  END IF;

  SELECT status INTO parent_status
  FROM catalog_release
  WHERE release_id = NEW.release_id;
  IF parent_status IS DISTINCT FROM 'DRAFT' THEN
    IF parent_status IN ('PUBLISHED', 'INACTIVE') THEN
      RAISE EXCEPTION USING MESSAGE = 'PUBLISHED_RELEASE_IMMUTABLE';
    END IF;
    RAISE EXCEPTION USING MESSAGE = 'ILLEGAL_STATE_TRANSITION';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION geo_grid_validate_admin_region_parent()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_level text;
  expected_parent_level text;
BEGIN
  IF NEW.region_level = 'COUNTRY' THEN
    RETURN NEW;
  END IF;

  expected_parent_level := CASE NEW.region_level
    WHEN 'PROVINCE' THEN 'COUNTRY'
    WHEN 'CITY' THEN 'PROVINCE'
    WHEN 'COUNTY' THEN 'CITY'
  END;

  SELECT region_level INTO parent_level
  FROM admin_region
  WHERE release_id = NEW.parent_region_release_id;

  IF parent_level IS DISTINCT FROM expected_parent_level THEN
    RAISE EXCEPTION USING MESSAGE = 'REGION_HIERARCHY_INCOMPATIBLE';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION geo_grid_validate_default_path()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  source_level text;
  target_level text;
  target_parent uuid;
BEGIN
  SELECT region_level INTO source_level
  FROM admin_region
  WHERE release_id = NEW.source_region_release_id;

  SELECT region_level, parent_region_release_id
  INTO target_level, target_parent
  FROM admin_region
  WHERE release_id = NEW.target_region_release_id;

  IF NEW.path_type = 'PROVINCE_TO_DEFAULT_CITY' THEN
    IF source_level IS DISTINCT FROM 'PROVINCE'
      OR target_level IS DISTINCT FROM 'CITY'
      OR target_parent IS DISTINCT FROM NEW.source_region_release_id
    THEN
      RAISE EXCEPTION USING MESSAGE = 'DEFAULT_PATH_CROSS_PROVINCE';
    END IF;
  ELSIF NEW.path_type = 'CITY_TO_DEFAULT_COUNTY' THEN
    IF source_level IS DISTINCT FROM 'CITY'
      OR target_level IS DISTINCT FROM 'COUNTY'
      OR target_parent IS DISTINCT FROM NEW.source_region_release_id
    THEN
      RAISE EXCEPTION USING MESSAGE = 'DEFAULT_PATH_CROSS_PROVINCE';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION geo_grid_release_payload_required()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  release_category text;
  payload_exists boolean;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN
    RETURN NEW;
  END IF;

  SELECT category_code INTO release_category
  FROM catalog_object
  WHERE object_id = NEW.object_id;

  payload_exists := CASE release_category
    WHEN 'ADMIN_REGION' THEN EXISTS (
      SELECT 1 FROM admin_region WHERE release_id = NEW.release_id
    )
    WHEN 'REGION_DEFAULT_PATH' THEN EXISTS (
      SELECT 1 FROM region_default_path WHERE release_id = NEW.release_id
    )
    WHEN 'GRID_AREA' THEN EXISTS (
      SELECT 1 FROM grid_area WHERE release_id = NEW.release_id
    )
    WHEN 'REGION_GRID_BINDING' THEN EXISTS (
      SELECT 1 FROM region_grid_binding WHERE release_id = NEW.release_id
    )
    WHEN 'PRICE_AREA' THEN EXISTS (
      SELECT 1 FROM price_area WHERE release_id = NEW.release_id
    )
    WHEN 'REGION_PRICE_AREA_BINDING' THEN EXISTS (
      SELECT 1 FROM region_price_area_binding WHERE release_id = NEW.release_id
    )
    WHEN 'REGION_RESOURCE_BINDING' THEN EXISTS (
      SELECT 1 FROM region_resource_binding WHERE release_id = NEW.release_id
    )
    ELSE true
  END;

  IF NOT payload_exists THEN
    RAISE EXCEPTION USING MESSAGE = 'GEO_GRID_PAYLOAD_REQUIRED';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER geo_grid_admin_region_category_trigger
BEFORE INSERT OR UPDATE OF release_id ON admin_region
FOR EACH ROW EXECUTE FUNCTION geo_grid_assert_release_category('ADMIN_REGION');
CREATE TRIGGER geo_grid_admin_region_payload_guard_trigger
BEFORE INSERT OR UPDATE OR DELETE ON admin_region
FOR EACH ROW EXECUTE FUNCTION geo_grid_payload_guard();
CREATE TRIGGER geo_grid_admin_region_parent_trigger
BEFORE INSERT OR UPDATE ON admin_region
FOR EACH ROW EXECUTE FUNCTION geo_grid_validate_admin_region_parent();

CREATE TRIGGER geo_grid_default_path_category_trigger
BEFORE INSERT OR UPDATE OF release_id ON region_default_path
FOR EACH ROW EXECUTE FUNCTION geo_grid_assert_release_category('REGION_DEFAULT_PATH');
CREATE TRIGGER geo_grid_default_path_payload_guard_trigger
BEFORE INSERT OR UPDATE OR DELETE ON region_default_path
FOR EACH ROW EXECUTE FUNCTION geo_grid_payload_guard();
CREATE TRIGGER geo_grid_default_path_validate_trigger
BEFORE INSERT OR UPDATE ON region_default_path
FOR EACH ROW EXECUTE FUNCTION geo_grid_validate_default_path();

CREATE TRIGGER geo_grid_grid_area_category_trigger
BEFORE INSERT OR UPDATE OF release_id ON grid_area
FOR EACH ROW EXECUTE FUNCTION geo_grid_assert_release_category('GRID_AREA');
CREATE TRIGGER geo_grid_grid_area_payload_guard_trigger
BEFORE INSERT OR UPDATE OR DELETE ON grid_area
FOR EACH ROW EXECUTE FUNCTION geo_grid_payload_guard();

CREATE TRIGGER geo_grid_region_grid_binding_category_trigger
BEFORE INSERT OR UPDATE OF release_id ON region_grid_binding
FOR EACH ROW EXECUTE FUNCTION geo_grid_assert_release_category('REGION_GRID_BINDING');
CREATE TRIGGER geo_grid_region_grid_binding_payload_guard_trigger
BEFORE INSERT OR UPDATE OR DELETE ON region_grid_binding
FOR EACH ROW EXECUTE FUNCTION geo_grid_payload_guard();

CREATE TRIGGER geo_grid_price_area_category_trigger
BEFORE INSERT OR UPDATE OF release_id ON price_area
FOR EACH ROW EXECUTE FUNCTION geo_grid_assert_release_category('PRICE_AREA');
CREATE TRIGGER geo_grid_price_area_payload_guard_trigger
BEFORE INSERT OR UPDATE OR DELETE ON price_area
FOR EACH ROW EXECUTE FUNCTION geo_grid_payload_guard();

CREATE TRIGGER geo_grid_region_price_binding_category_trigger
BEFORE INSERT OR UPDATE OF release_id ON region_price_area_binding
FOR EACH ROW EXECUTE FUNCTION geo_grid_assert_release_category('REGION_PRICE_AREA_BINDING');
CREATE TRIGGER geo_grid_region_price_binding_payload_guard_trigger
BEFORE INSERT OR UPDATE OR DELETE ON region_price_area_binding
FOR EACH ROW EXECUTE FUNCTION geo_grid_payload_guard();

CREATE TRIGGER geo_grid_region_resource_binding_category_trigger
BEFORE INSERT OR UPDATE OF release_id ON region_resource_binding
FOR EACH ROW EXECUTE FUNCTION geo_grid_assert_release_category('REGION_RESOURCE_BINDING');
CREATE TRIGGER geo_grid_region_resource_binding_payload_guard_trigger
BEFORE INSERT OR UPDATE OR DELETE ON region_resource_binding
FOR EACH ROW EXECUTE FUNCTION geo_grid_payload_guard();

CREATE TRIGGER geo_grid_release_payload_required_trigger
AFTER UPDATE OF status ON catalog_release
FOR EACH ROW EXECUTE FUNCTION geo_grid_release_payload_required();

INSERT INTO schema_migration (version)
VALUES ('000002_geo_grid_initial');

COMMIT;
