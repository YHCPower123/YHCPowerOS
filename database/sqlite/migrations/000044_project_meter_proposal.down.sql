BEGIN;
DROP TABLE project_meter_proposal;
DELETE FROM schema_migration WHERE version='000044_project_meter_proposal';
COMMIT;
