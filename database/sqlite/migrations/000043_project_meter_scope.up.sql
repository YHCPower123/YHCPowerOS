BEGIN;
CREATE TABLE project_meter_scope (
  root_project_id TEXT NOT NULL REFERENCES project(project_id) ON DELETE CASCADE,
  workspace_id TEXT PRIMARY KEY REFERENCES project(project_id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 1),
  number TEXT CHECK (number IS NULL OR length(number) BETWEEN 1 AND 80),
  UNIQUE (root_project_id, ordinal),
  UNIQUE (root_project_id, number),
  CHECK ((ordinal = 1) = (root_project_id = workspace_id))
);
INSERT INTO schema_migration(version) VALUES('000043_project_meter_scope');
COMMIT;
