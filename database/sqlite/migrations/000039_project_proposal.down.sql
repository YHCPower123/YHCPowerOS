BEGIN;
CREATE TEMP TABLE project_proposal_down_guard(value INTEGER);
CREATE TEMP TRIGGER project_proposal_down_nonempty BEFORE INSERT ON project_proposal_down_guard
WHEN EXISTS(SELECT 1 FROM project_proposal) OR EXISTS(SELECT 1 FROM project_proposal_settings)
BEGIN SELECT RAISE(ROLLBACK,'PROJECT_PROPOSAL_NOT_EMPTY'); END;
INSERT INTO project_proposal_down_guard VALUES(1);
DROP TRIGGER project_proposal_down_nonempty;
DROP TABLE project_proposal_down_guard;
DROP TRIGGER project_proposal_no_delete;
DROP TRIGGER project_proposal_no_update;
DROP TRIGGER project_proposal_archive_binding;
DROP TABLE project_proposal;
DROP TABLE project_proposal_settings;
DELETE FROM schema_migration WHERE version='000039_project_proposal';
COMMIT;
