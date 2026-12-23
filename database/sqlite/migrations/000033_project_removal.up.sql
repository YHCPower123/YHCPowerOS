BEGIN;
CREATE TABLE project_removal (
 project_id TEXT PRIMARY KEY NOT NULL REFERENCES project(project_id),
 removed_at TEXT NOT NULL CHECK(strftime('%Y-%m-%dT%H:%M:%fZ',removed_at) IS NOT NULL AND substr(removed_at,-1)='Z')
);
INSERT INTO schema_migration(version) VALUES('000033_project_removal');
COMMIT;
