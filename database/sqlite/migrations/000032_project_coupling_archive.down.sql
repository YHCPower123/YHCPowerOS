BEGIN;
CREATE TEMP TABLE project_coupling_down_guard(value INTEGER);
CREATE TEMP TRIGGER project_coupling_down_nonempty BEFORE INSERT ON project_coupling_down_guard
WHEN EXISTS(SELECT 1 FROM project_coupling_archive)
BEGIN SELECT RAISE(ROLLBACK,'PROJECT_COUPLING_ARCHIVE_NOT_EMPTY'); END;
INSERT INTO project_coupling_down_guard VALUES(1);
DROP TRIGGER project_coupling_down_nonempty;
DROP TABLE project_coupling_down_guard;
DROP TRIGGER project_coupling_archive_no_update;
DROP TRIGGER project_coupling_archive_no_delete;
DROP TABLE project_coupling_archive;
DELETE FROM schema_migration WHERE version='000032_project_coupling_archive';
COMMIT;
