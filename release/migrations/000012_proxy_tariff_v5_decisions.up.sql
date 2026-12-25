BEGIN;

ALTER TABLE proxy_tariff_v3
  ADD COLUMN pending_component_codes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE proxy_tariff_v5_decision (
  decision_id UUID PRIMARY KEY,
  candidate_id UUID NOT NULL REFERENCES catalog_import_candidate(candidate_id),
  business_key TEXT NOT NULL,
  decision_key TEXT NOT NULL,
  decision_kind TEXT NOT NULL CHECK (decision_kind IN ('ROW', 'COMPONENT')),
  component_code TEXT,
  selected_row_key TEXT NOT NULL,
  selected_component_ordinal INTEGER,
  candidate_revision INTEGER NOT NULL,
  source_sha256 TEXT NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL,
  decided_by UUID NOT NULL,
  UNIQUE (candidate_id, decision_key),
  CHECK ((decision_kind='ROW' AND component_code IS NULL AND selected_component_ordinal IS NULL)
      OR (decision_kind='COMPONENT' AND component_code IS NOT NULL AND selected_component_ordinal >= 0))
);

CREATE TABLE proxy_tariff_v5_key_publication (
  release_id UUID PRIMARY KEY REFERENCES catalog_release(release_id),
  candidate_id UUID NOT NULL REFERENCES catalog_import_candidate(candidate_id),
  business_key TEXT NOT NULL,
  publication_revision INTEGER NOT NULL CHECK (publication_revision > 0),
  selected_row_key TEXT NOT NULL,
  workbook_sha256 TEXT NOT NULL,
  pending_component_codes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  published_at TIMESTAMPTZ NOT NULL,
  published_by UUID NOT NULL,
  UNIQUE (candidate_id, business_key, publication_revision)
);

INSERT INTO schema_migration(version) VALUES ('000012_proxy_tariff_v5_decisions');
COMMIT;
