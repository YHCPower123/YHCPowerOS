PRAGMA foreign_keys = ON;

BEGIN;

CREATE TABLE local_unassigned_draft (
  slot TEXT PRIMARY KEY CHECK (slot = 'active'),
  scratch_id TEXT NOT NULL UNIQUE
    CHECK (length(scratch_id) = 36 AND lower(scratch_id) = scratch_id
      AND substr(scratch_id, 9, 1) = '-' AND substr(scratch_id, 14, 1) = '-'
      AND substr(scratch_id, 19, 1) = '-' AND substr(scratch_id, 24, 1) = '-'
      AND replace(scratch_id, '-', '') NOT GLOB '*[^0-9a-f]*'),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  draft_json TEXT NOT NULL CHECK (json_valid(draft_json)),
  saved_at TEXT NOT NULL
    CHECK (saved_at GLOB '????-??-??T??:??:??*Z' AND datetime(saved_at) IS NOT NULL)
);

CREATE TABLE project_working_draft (
  project_id TEXT PRIMARY KEY REFERENCES project(project_id),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  draft_json TEXT NOT NULL CHECK (json_valid(draft_json)),
  saved_at TEXT NOT NULL
    CHECK (saved_at GLOB '????-??-??T??:??:??*Z' AND datetime(saved_at) IS NOT NULL)
);

INSERT INTO schema_migration (version)
VALUES ('000002_project_working_draft');

COMMIT;
