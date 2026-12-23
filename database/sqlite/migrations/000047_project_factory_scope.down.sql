BEGIN;
CREATE TEMP TABLE require_empty_factory_scope (count INTEGER CHECK(count=0));
INSERT INTO require_empty_factory_scope SELECT count(*) FROM project_factory_scope;
DROP TABLE require_empty_factory_scope;
DROP TABLE project_factory_scope;
DELETE FROM schema_migration WHERE version='000047_project_factory_scope';
COMMIT;
