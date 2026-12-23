BEGIN;
CREATE TABLE project_coupling_archive (
 project_version_id TEXT PRIMARY KEY NOT NULL REFERENCES project_version(project_version_id),
 schema_version INTEGER NOT NULL CHECK(schema_version=1),
 payload_json TEXT NOT NULL CHECK(json_valid(payload_json) AND json_type(payload_json)='object'),
 payload_sha256 TEXT NOT NULL CHECK(length(payload_sha256)=64 AND payload_sha256 NOT GLOB '*[^a-f0-9]*'),
 created_at TEXT NOT NULL CHECK(strftime('%Y-%m-%dT%H:%M:%fZ',created_at) IS NOT NULL AND substr(created_at,-1)='Z')
);
CREATE TRIGGER project_coupling_archive_no_update BEFORE UPDATE ON project_coupling_archive
BEGIN SELECT RAISE(ABORT,'PROJECT_COUPLING_ARCHIVE_IMMUTABLE'); END;
CREATE TRIGGER project_coupling_archive_no_delete BEFORE DELETE ON project_coupling_archive
BEGIN SELECT RAISE(ABORT,'PROJECT_COUPLING_ARCHIVE_IMMUTABLE'); END;
INSERT INTO schema_migration(version) VALUES('000032_project_coupling_archive');
COMMIT;
