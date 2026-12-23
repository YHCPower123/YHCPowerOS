PRAGMA foreign_keys = ON;
BEGIN;

ALTER TABLE platform_catalog_package
  ADD COLUMN source_issues_complete INTEGER NOT NULL DEFAULT 0 CHECK (source_issues_complete IN (0, 1));

INSERT INTO schema_migration (version) VALUES ('000009_catalog_source_issues_repair');
COMMIT;
