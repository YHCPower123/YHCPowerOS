-- Internal Working Data. Legacy initializations remain explicitly without defaults.
BEGIN IMMEDIATE;
ALTER TABLE project_load_initialization ADD COLUMN defaults_required INTEGER NOT NULL DEFAULT 0 CHECK(defaults_required IN (0,1));
CREATE TABLE project_load_defaults (
 project_id TEXT PRIMARY KEY NOT NULL REFERENCES project_load_initialization(project_id) ON DELETE CASCADE,
 state_json TEXT NOT NULL CHECK(json_valid(state_json)),
 state_hash TEXT NOT NULL CHECK(length(state_hash)=64)
);
INSERT INTO schema_migration(version) VALUES('000014_project_load_defaults');
COMMIT;
