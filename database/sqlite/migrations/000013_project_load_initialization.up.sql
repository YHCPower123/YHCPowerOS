-- Internal Desktop Working Data; no backfill or change to historical drafts.
BEGIN IMMEDIATE;
ALTER TABLE project ADD COLUMN load_initialization_operation_id TEXT;
CREATE UNIQUE INDEX project_load_operation ON project(load_initialization_operation_id)
 WHERE load_initialization_operation_id IS NOT NULL;
CREATE TABLE project_load_initialization (
 project_id TEXT PRIMARY KEY NOT NULL REFERENCES project(project_id) ON DELETE CASCADE,
 state_json TEXT NOT NULL CHECK(json_valid(state_json)),
 state_hash TEXT NOT NULL CHECK(length(state_hash)=64)
);
CREATE TABLE project_meter_load (
 project_id TEXT NOT NULL REFERENCES project(project_id) ON DELETE CASCADE,
 meter_id TEXT NOT NULL CHECK(length(trim(meter_id))>0),
 revision INTEGER NOT NULL CHECK(revision>0),
 content_json TEXT NOT NULL CHECK(json_valid(content_json)),
 content_hash TEXT NOT NULL CHECK(length(content_hash)=64),
 PRIMARY KEY(project_id,meter_id)
);
INSERT INTO schema_migration(version) VALUES('000013_project_load_initialization');
COMMIT;
