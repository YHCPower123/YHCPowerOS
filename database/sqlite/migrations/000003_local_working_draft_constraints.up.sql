PRAGMA foreign_keys = ON;

BEGIN;

CREATE TEMP TABLE draft_constraint_upgrade_guard (
  valid INTEGER NOT NULL CHECK (valid = 1)
);
INSERT INTO draft_constraint_upgrade_guard (valid)
SELECT CASE WHEN EXISTS (
  SELECT 1 FROM local_unassigned_draft WHERE slot IS NULL OR slot <> 'active'
) OR EXISTS (
  SELECT 1 FROM project_working_draft AS draft
  WHERE draft.project_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM project WHERE project_id = draft.project_id)
) THEN 0 ELSE 1 END;
DROP TABLE draft_constraint_upgrade_guard;

CREATE TRIGGER local_unassigned_draft_slot_required_insert
BEFORE INSERT ON local_unassigned_draft
WHEN NEW.slot IS NULL
BEGIN SELECT RAISE(ABORT, 'LOCAL_UNASSIGNED_DRAFT_SLOT_REQUIRED'); END;

CREATE TRIGGER local_unassigned_draft_slot_required_update
BEFORE UPDATE OF slot ON local_unassigned_draft
WHEN NEW.slot IS NULL
BEGIN SELECT RAISE(ABORT, 'LOCAL_UNASSIGNED_DRAFT_SLOT_REQUIRED'); END;

CREATE TRIGGER project_working_draft_project_required_insert
BEFORE INSERT ON project_working_draft
WHEN NEW.project_id IS NULL
  OR NOT EXISTS (SELECT 1 FROM project WHERE project_id = NEW.project_id)
BEGIN SELECT RAISE(ABORT, 'PROJECT_WORKING_DRAFT_PROJECT_REQUIRED'); END;

CREATE TRIGGER project_working_draft_project_required_update
BEFORE UPDATE OF project_id ON project_working_draft
WHEN NEW.project_id IS NULL
  OR NOT EXISTS (SELECT 1 FROM project WHERE project_id = NEW.project_id)
BEGIN SELECT RAISE(ABORT, 'PROJECT_WORKING_DRAFT_PROJECT_REQUIRED'); END;

INSERT INTO schema_migration (version)
VALUES ('000003_local_working_draft_constraints');

COMMIT;
