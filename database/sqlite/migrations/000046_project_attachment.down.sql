BEGIN;
DROP TABLE project_attachment;
DROP TABLE project_cloud_owner;
DELETE FROM schema_migration WHERE version='000046_project_attachment';
COMMIT;
