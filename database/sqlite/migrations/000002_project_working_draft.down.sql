PRAGMA foreign_keys = ON;

BEGIN;

DROP TABLE project_working_draft;
DROP TABLE local_unassigned_draft;

DELETE FROM schema_migration
WHERE version = '000002_project_working_draft';

COMMIT;
