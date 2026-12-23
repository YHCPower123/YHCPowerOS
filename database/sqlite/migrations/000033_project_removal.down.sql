BEGIN;
CREATE TEMP TABLE project_removal_down_guard(value INTEGER);
CREATE TEMP TRIGGER project_removal_down_nonempty BEFORE INSERT ON project_removal_down_guard
WHEN EXISTS(SELECT 1 FROM project_removal)
BEGIN SELECT RAISE(ROLLBACK,'PROJECT_REMOVAL_NOT_EMPTY'); END;
INSERT INTO project_removal_down_guard VALUES(1);
DROP TRIGGER project_removal_down_nonempty;
DROP TABLE project_removal_down_guard;
DROP TABLE project_removal;
DELETE FROM schema_migration WHERE version='000033_project_removal';
COMMIT;
