PRAGMA foreign_keys = ON;
BEGIN;

CREATE TABLE personal_price_copy (
  copy_id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
  source_package_id TEXT NOT NULL CHECK (length(source_package_id) = 64),
  region_object_id TEXT NOT NULL,
  price_area_object_id TEXT NOT NULL,
  filter_json TEXT NOT NULL CHECK (json_valid(filter_json)),
  records_json TEXT NOT NULL CHECK (json_valid(records_json) AND json_type(records_json) = 'array'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX personal_price_copy_updated_at ON personal_price_copy(updated_at DESC);

INSERT INTO schema_migration (version) VALUES ('000005_personal_price_library');
COMMIT;
