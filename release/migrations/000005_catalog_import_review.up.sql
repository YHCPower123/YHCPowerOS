BEGIN;

CREATE TABLE catalog_import_batch (
  batch_id uuid PRIMARY KEY,
  source_manifest_sha256 text NOT NULL CHECK (source_manifest_sha256 ~ '^[0-9a-f]{64}$'),
  importer_version text NOT NULL CHECK (btrim(importer_version) <> ''),
  request_digest text NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
  status text NOT NULL CHECK (status IN ('APPLIED','ROLLED_BACK','FAILED')),
  summary_json jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  applied_at timestamptz NULL,
  applied_by uuid NULL,
  rolled_back_at timestamptz NULL,
  rolled_back_by uuid NULL,
  rollback_reason text NULL,
  UNIQUE (source_manifest_sha256, importer_version),
  CHECK ((status='APPLIED' AND applied_at IS NOT NULL AND applied_by IS NOT NULL) OR status<>'APPLIED')
);

CREATE TABLE catalog_import_candidate (
  candidate_id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES catalog_import_batch(batch_id),
  target_catalog_type text NOT NULL CHECK (target_catalog_type IN ('geo-grid','tou-plans','proxy-tariffs')),
  target_category_code text NOT NULL CHECK (target_category_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  source_asset_id text NOT NULL CHECK (btrim(source_asset_id) <> ''),
  source_locator text NOT NULL CHECK (btrim(source_locator) <> ''),
  source_version text NOT NULL CHECK (btrim(source_version) <> ''),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  source_record_key text NOT NULL CHECK (btrim(source_record_key) <> ''),
  province_code text NULL,
  grid_area_code text NULL,
  classification text NOT NULL CHECK (classification IN ('VERIFIED_PUBLISHABLE','PENDING_REVIEW','MISSING')),
  candidate_status text NOT NULL DEFAULT 'ACTIVE' CHECK (candidate_status IN ('ACTIVE','INVALIDATED')),
  raw_payload jsonb NOT NULL,
  mapped_payload jsonb NULL,
  conflict_group text NULL,
  blocker_codes jsonb NOT NULL CHECK (jsonb_typeof(blocker_codes)='array'),
  issues_json jsonb NOT NULL CHECK (jsonb_typeof(issues_json)='array'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  invalidated_at timestamptz NULL,
  invalidated_by uuid NULL,
  invalidated_reason text NULL,
  UNIQUE (batch_id, target_category_code, source_record_key),
  CHECK (candidate_status='ACTIVE' OR (invalidated_at IS NOT NULL AND invalidated_by IS NOT NULL AND btrim(invalidated_reason) <> ''))
);

CREATE INDEX catalog_import_candidate_review_idx
  ON catalog_import_candidate(target_catalog_type, classification, province_code, grid_area_code, candidate_status);

CREATE TABLE catalog_import_event (
  event_id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES catalog_import_batch(batch_id),
  candidate_id uuid NULL REFERENCES catalog_import_candidate(candidate_id),
  sequence bigint NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('BATCH_APPLIED','BATCH_ROLLED_BACK')),
  before_json jsonb NULL,
  after_json jsonb NULL,
  reason text NULL,
  actor_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL,
  UNIQUE (batch_id, sequence)
);

CREATE FUNCTION catalog_import_event_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING MESSAGE='CATALOG_IMPORT_EVENT_APPEND_ONLY';
END;
$$;

CREATE TRIGGER catalog_import_event_append_only_trigger
  BEFORE UPDATE OR DELETE ON catalog_import_event
  FOR EACH ROW EXECUTE FUNCTION catalog_import_event_append_only();

INSERT INTO schema_migration(version) VALUES ('000005_catalog_import_review');
COMMIT;
