BEGIN;

CREATE TABLE schema_migration (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE catalog_object (
  object_id uuid PRIMARY KEY,
  category_code text NOT NULL
    CHECK (category_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  scope_type text NOT NULL
    CHECK (scope_type IN ('GLOBAL', 'OEM')),
  owner_oem_id uuid NULL,
  created_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  CONSTRAINT catalog_object_scope_owner_ck CHECK (
    (scope_type = 'GLOBAL' AND owner_oem_id IS NULL)
    OR (scope_type = 'OEM' AND owner_oem_id IS NOT NULL)
  )
);

CREATE TABLE catalog_release (
  release_id uuid PRIMARY KEY,
  object_id uuid NOT NULL REFERENCES catalog_object(object_id),
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL CHECK (status IN ('DRAFT', 'PUBLISHED', 'INACTIVE')),
  valid_from timestamptz NOT NULL,
  valid_to timestamptz NULL,
  created_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  published_at timestamptz NULL,
  published_by uuid NULL,
  schema_version text NOT NULL CHECK (schema_version = '1.0.0'),
  CONSTRAINT catalog_release_object_version_uk UNIQUE (object_id, version),
  CONSTRAINT catalog_release_valid_window_ck
    CHECK (valid_to IS NULL OR valid_to > valid_from),
  CONSTRAINT catalog_release_publication_audit_ck CHECK (
    (status = 'DRAFT' AND published_at IS NULL AND published_by IS NULL)
    OR
    (status IN ('PUBLISHED', 'INACTIVE')
      AND published_at IS NOT NULL AND published_by IS NOT NULL)
  )
);

CREATE TABLE catalog_release_source (
  source_id uuid NOT NULL,
  release_id uuid NOT NULL REFERENCES catalog_release(release_id),
  source_type_code text NOT NULL
    CHECK (source_type_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  locator text NOT NULL CHECK (btrim(locator) <> ''),
  source_version text NULL CHECK (
    source_version IS NULL OR btrim(source_version) <> ''
  ),
  sha256 text NULL CHECK (
    sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT catalog_release_source_release_source_uk
    UNIQUE (release_id, source_id)
);

CREATE FUNCTION catalog_object_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION USING MESSAGE = 'CATALOG_OBJECT_IMMUTABLE';
END;
$$;

CREATE TRIGGER catalog_object_immutable_trigger
BEFORE UPDATE OR DELETE ON catalog_object
FOR EACH ROW EXECUTE FUNCTION catalog_object_immutable();

CREATE FUNCTION catalog_release_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION USING MESSAGE = 'ILLEGAL_STATE_TRANSITION';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('PUBLISHED', 'INACTIVE') THEN
      RAISE EXCEPTION USING MESSAGE = 'PUBLISHED_RELEASE_IMMUTABLE';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'DRAFT' THEN
    IF NEW.status NOT IN ('DRAFT', 'PUBLISHED') THEN
      RAISE EXCEPTION USING MESSAGE = 'ILLEGAL_STATE_TRANSITION';
    END IF;
    IF NEW.status = 'PUBLISHED' AND NOT EXISTS (
      SELECT 1
      FROM catalog_release_source
      WHERE release_id = OLD.release_id
    ) THEN
      RAISE EXCEPTION USING MESSAGE = 'SOURCE_REQUIRED';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'PUBLISHED' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW.status NOT IN ('PUBLISHED', 'INACTIVE') THEN
      RAISE EXCEPTION USING MESSAGE = 'ILLEGAL_STATE_TRANSITION';
    END IF;
    IF NEW.status = 'INACTIVE'
      AND ROW(
        NEW.release_id,
        NEW.object_id,
        NEW.version,
        NEW.valid_from,
        NEW.valid_to,
        NEW.created_at,
        NEW.created_by,
        NEW.published_at,
        NEW.published_by,
        NEW.schema_version
      ) IS NOT DISTINCT FROM ROW(
        OLD.release_id,
        OLD.object_id,
        OLD.version,
        OLD.valid_from,
        OLD.valid_to,
        OLD.created_at,
        OLD.created_by,
        OLD.published_at,
        OLD.published_by,
        OLD.schema_version
      )
    THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION USING MESSAGE = 'PUBLISHED_RELEASE_IMMUTABLE';
  END IF;

  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF NEW.status <> 'INACTIVE' THEN
    RAISE EXCEPTION USING MESSAGE = 'ILLEGAL_STATE_TRANSITION';
  END IF;
  RAISE EXCEPTION USING MESSAGE = 'PUBLISHED_RELEASE_IMMUTABLE';
END;
$$;

CREATE TRIGGER catalog_release_guard_trigger
BEFORE INSERT OR UPDATE OR DELETE ON catalog_release
FOR EACH ROW EXECUTE FUNCTION catalog_release_guard();

CREATE FUNCTION catalog_release_source_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_release_id uuid;
  parent_status text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT status
    INTO parent_status
    FROM catalog_release
    WHERE release_id = OLD.release_id;

    IF parent_status IN ('PUBLISHED', 'INACTIVE') THEN
      RAISE EXCEPTION USING MESSAGE = 'PUBLISHED_RELEASE_IMMUTABLE';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    parent_release_id := OLD.release_id;
  ELSE
    parent_release_id := NEW.release_id;
  END IF;

  SELECT status
  INTO parent_status
  FROM catalog_release
  WHERE release_id = parent_release_id;

  IF parent_status IN ('PUBLISHED', 'INACTIVE') THEN
    RAISE EXCEPTION USING MESSAGE = 'PUBLISHED_RELEASE_IMMUTABLE';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER catalog_release_source_guard_trigger
BEFORE INSERT OR UPDATE OR DELETE ON catalog_release_source
FOR EACH ROW EXECUTE FUNCTION catalog_release_source_guard();

INSERT INTO schema_migration (version)
VALUES ('000001_catalog_core_initial');

COMMIT;
