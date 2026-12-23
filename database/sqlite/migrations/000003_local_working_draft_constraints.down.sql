PRAGMA foreign_keys = ON;

BEGIN;

DROP TRIGGER project_working_draft_project_required_update;
DROP TRIGGER project_working_draft_project_required_insert;
DROP TRIGGER local_unassigned_draft_slot_required_update;
DROP TRIGGER local_unassigned_draft_slot_required_insert;

DELETE FROM schema_migration
WHERE version = '000003_local_working_draft_constraints';

COMMIT;
