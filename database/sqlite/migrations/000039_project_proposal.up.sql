BEGIN;

CREATE TABLE project_proposal_settings (
 project_id TEXT PRIMARY KEY NOT NULL REFERENCES project(project_id),
 revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 content_json TEXT NOT NULL CHECK(json_valid(content_json) AND json_type(content_json)='object')
);

CREATE TABLE project_proposal (
 proposal_id TEXT PRIMARY KEY NOT NULL,
 project_id TEXT NOT NULL REFERENCES project(project_id),
 number INTEGER NOT NULL CHECK(number BETWEEN 1 AND 9007199254740991),
 project_version_id TEXT NOT NULL UNIQUE REFERENCES project_coupling_archive(project_version_id),
 draft_revision INTEGER NOT NULL CHECK(draft_revision BETWEEN 1 AND 9007199254740991),
 archive_sha256 TEXT NOT NULL CHECK(length(archive_sha256)=64 AND archive_sha256 NOT GLOB '*[^a-f0-9]*'),
 adopted_at TEXT NOT NULL CHECK(strftime('%Y-%m-%dT%H:%M:%fZ',adopted_at) IS NOT NULL AND substr(adopted_at,-1)='Z'),
 basis TEXT NOT NULL CHECK(basis IN ('INVESTOR','MARKET')),
 display_json TEXT NOT NULL CHECK(json_valid(display_json) AND json_type(display_json)='object'),
 settings_json TEXT NOT NULL CHECK(json_valid(settings_json) AND json_type(settings_json)='object'),
 UNIQUE(project_id,number)
);

CREATE TRIGGER project_proposal_archive_binding BEFORE INSERT ON project_proposal
WHEN NOT EXISTS (
 SELECT 1 FROM project_coupling_archive a JOIN project_version v USING(project_version_id)
 WHERE v.project_id=NEW.project_id AND a.project_version_id=NEW.project_version_id
 AND a.payload_sha256=NEW.archive_sha256
)
BEGIN SELECT RAISE(ABORT,'PROJECT_PROPOSAL_ARCHIVE_MISMATCH'); END;

CREATE TRIGGER project_proposal_no_update BEFORE UPDATE ON project_proposal
BEGIN SELECT RAISE(ABORT,'PROJECT_PROPOSAL_IMMUTABLE'); END;

CREATE TRIGGER project_proposal_no_delete BEFORE DELETE ON project_proposal
BEGIN SELECT RAISE(ABORT,'PROJECT_PROPOSAL_IMMUTABLE'); END;

INSERT INTO schema_migration(version) VALUES('000039_project_proposal');
COMMIT;
