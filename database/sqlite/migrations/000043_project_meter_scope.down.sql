BEGIN;
-- Refuse a schema rollback once independently saved meter workspaces exist.
CREATE TEMP TABLE require_empty_meter_scope (count INTEGER CHECK(count = 0));
INSERT INTO require_empty_meter_scope SELECT count(*) FROM project_meter_scope;
DROP TABLE require_empty_meter_scope;
DROP TABLE project_meter_scope;
DELETE FROM schema_migration WHERE version='000043_project_meter_scope';
COMMIT;
