BEGIN;

CREATE TABLE catalog_import_review_draft (
  candidate_id uuid PRIMARY KEY REFERENCES catalog_import_candidate(candidate_id),
  base_candidate_revision integer NOT NULL CHECK (base_candidate_revision > 0),
  draft_payload jsonb NOT NULL CHECK (jsonb_typeof(draft_payload) = 'object'),
  review_note text NULL,
  revision integer NOT NULL CHECK (revision > 0),
  created_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL,
  updated_by uuid NOT NULL
);

CREATE TABLE catalog_import_review_draft_event (
  event_id uuid PRIMARY KEY,
  candidate_id uuid NOT NULL REFERENCES catalog_import_candidate(candidate_id),
  draft_revision integer NOT NULL CHECK (draft_revision > 0),
  before_sha256 text NULL CHECK (before_sha256 IS NULL OR before_sha256 ~ '^[0-9a-f]{64}$'),
  after_sha256 text NOT NULL CHECK (after_sha256 ~ '^[0-9a-f]{64}$'),
  changed_paths_json jsonb NOT NULL CHECK (jsonb_typeof(changed_paths_json) = 'array'),
  actor_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL,
  UNIQUE (candidate_id, draft_revision)
);

CREATE FUNCTION catalog_import_review_draft_event_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING MESSAGE='CATALOG_IMPORT_REVIEW_DRAFT_EVENT_APPEND_ONLY';
END;
$$;

CREATE TRIGGER catalog_import_review_draft_event_append_only_trigger
  BEFORE UPDATE OR DELETE ON catalog_import_review_draft_event
  FOR EACH ROW EXECUTE FUNCTION catalog_import_review_draft_event_append_only();

INSERT INTO schema_migration(version) VALUES ('000006_catalog_import_review_draft');
COMMIT;
