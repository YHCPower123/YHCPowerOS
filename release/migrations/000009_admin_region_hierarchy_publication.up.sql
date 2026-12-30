BEGIN;

ALTER TABLE admin_region DROP CONSTRAINT admin_region_display_name_check;

ALTER TABLE catalog_review_publication
  ADD COLUMN publication_scope text NOT NULL DEFAULT 'CANDIDATE'
    CHECK (publication_scope IN ('CANDIDATE','ADMIN_REGION_SUBTREE','HIERARCHY_SEMANTICS_RECONCILIATION')),
  ADD COLUMN scope_root_region_code text NULL,
  ADD COLUMN candidate_count integer NOT NULL DEFAULT 1 CHECK (candidate_count >= 1),
  ADD COLUMN draft_count integer NOT NULL DEFAULT 0 CHECK (draft_count >= 0),
  ADD COLUMN descendant_draft_count integer NOT NULL DEFAULT 0 CHECK (descendant_draft_count >= 0 AND descendant_draft_count <= draft_count),
  ADD COLUMN operation_code text NULL CHECK (operation_code IS NULL OR operation_code='HIERARCHY_SEMANTICS_RECONCILIATION'),
  ADD COLUMN source_publication_id uuid NULL REFERENCES catalog_review_publication(publication_id),
  ADD CONSTRAINT catalog_review_publication_reconciliation_pair_check CHECK (
    (operation_code IS NULL AND source_publication_id IS NULL)
    OR (operation_code='HIERARCHY_SEMANTICS_RECONCILIATION' AND source_publication_id IS NOT NULL)
  );

CREATE TABLE catalog_review_publication_candidate (
  publication_id uuid NOT NULL REFERENCES catalog_review_publication(publication_id),
  candidate_id uuid NOT NULL REFERENCES catalog_import_candidate(candidate_id),
  candidate_revision integer NOT NULL CHECK (candidate_revision > 0),
  draft_revision integer NULL CHECK (draft_revision IS NULL OR draft_revision > 0),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  release_id uuid NOT NULL REFERENCES catalog_release(release_id),
  publication_order integer NOT NULL CHECK (publication_order >= 1),
  used_draft boolean NOT NULL,
  PRIMARY KEY (publication_id,candidate_id),
  UNIQUE (publication_id,publication_order),
  UNIQUE (release_id)
);

CREATE INDEX catalog_review_publication_candidate_lookup_idx
  ON catalog_review_publication_candidate(candidate_id,candidate_revision,draft_revision);

INSERT INTO catalog_review_publication_candidate(
  publication_id,candidate_id,candidate_revision,draft_revision,source_sha256,release_id,publication_order,used_draft
)
SELECT p.publication_id,p.candidate_id,p.candidate_revision,p.draft_revision,p.source_sha256,pr.release_id,1,p.draft_revision IS NOT NULL
FROM catalog_review_publication p
JOIN catalog_review_publication_release pr ON pr.publication_id=p.publication_id AND pr.release_order=1
WHERE p.target_catalog_type='geo-grid';

CREATE TRIGGER catalog_review_publication_candidate_append_only_trigger
  BEFORE UPDATE OR DELETE ON catalog_review_publication_candidate
  FOR EACH ROW EXECUTE FUNCTION catalog_review_publication_append_only();

DROP TRIGGER catalog_review_issue_resolution_consistency_trigger ON catalog_review_issue_resolution;
DROP FUNCTION catalog_review_issue_resolution_consistent();

ALTER TABLE catalog_review_issue_resolution
  DROP CONSTRAINT catalog_review_issue_resolution_pkey,
  ADD PRIMARY KEY (publication_id,candidate_id,blocker_code);

CREATE FUNCTION catalog_review_issue_resolution_consistent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE publication catalog_review_publication%ROWTYPE; member catalog_review_publication_candidate%ROWTYPE;
BEGIN
  SELECT * INTO publication FROM catalog_review_publication WHERE publication_id=NEW.publication_id;
  IF publication.published_at IS DISTINCT FROM NEW.resolved_at
    OR publication.published_by IS DISTINCT FROM NEW.resolved_by
  THEN RAISE EXCEPTION USING MESSAGE='CATALOG_REVIEW_ISSUE_RESOLUTION_MISMATCH'; END IF;
  IF publication.publication_scope='CANDIDATE' THEN
    IF publication.candidate_id IS DISTINCT FROM NEW.candidate_id
      OR publication.candidate_revision IS DISTINCT FROM NEW.candidate_revision
      OR publication.draft_revision IS DISTINCT FROM NEW.draft_revision
    THEN RAISE EXCEPTION USING MESSAGE='CATALOG_REVIEW_ISSUE_RESOLUTION_MISMATCH'; END IF;
  ELSE
    SELECT * INTO member FROM catalog_review_publication_candidate
      WHERE publication_id=NEW.publication_id AND candidate_id=NEW.candidate_id;
    IF member.candidate_id IS NULL
      OR member.candidate_revision IS DISTINCT FROM NEW.candidate_revision
      OR member.draft_revision IS DISTINCT FROM NEW.draft_revision
    THEN RAISE EXCEPTION USING MESSAGE='CATALOG_REVIEW_ISSUE_RESOLUTION_MISMATCH'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER catalog_review_issue_resolution_consistency_trigger
  BEFORE INSERT ON catalog_review_issue_resolution
  FOR EACH ROW EXECUTE FUNCTION catalog_review_issue_resolution_consistent();

INSERT INTO schema_migration(version) VALUES ('000009_admin_region_hierarchy_publication');
COMMIT;
