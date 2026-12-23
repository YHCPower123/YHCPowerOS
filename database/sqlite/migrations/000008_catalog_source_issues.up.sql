PRAGMA foreign_keys = ON;
BEGIN;

ALTER TABLE platform_catalog_record
  ADD COLUMN source_issues_json TEXT CHECK (source_issues_json IS NULL OR json_valid(source_issues_json));

INSERT INTO schema_migration (version) VALUES ('000008_catalog_source_issues');
COMMIT;
