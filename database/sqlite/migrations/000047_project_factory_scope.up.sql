BEGIN;
CREATE TABLE project_factory_scope (
 root_project_id TEXT PRIMARY KEY REFERENCES project(project_id),
 workspace_id TEXT NOT NULL UNIQUE REFERENCES project(project_id),
 CHECK(root_project_id<>workspace_id)
);
INSERT INTO schema_migration(version) VALUES('000047_project_factory_scope');
COMMIT;
