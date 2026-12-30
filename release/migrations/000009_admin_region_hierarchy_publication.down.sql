BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM admin_region WHERE btrim(display_name)='')
    OR EXISTS (
      SELECT 1 FROM catalog_review_publication
      WHERE publication_scope <> 'CANDIDATE'
         OR candidate_count <> 1
         OR draft_count <> CASE WHEN draft_revision IS NULL THEN 0 ELSE 1 END
         OR descendant_draft_count <> 0
    )
    OR EXISTS (
      SELECT 1
      FROM catalog_review_publication_candidate pc
      JOIN catalog_review_publication p USING(publication_id)
      WHERE pc.candidate_id <> p.candidate_id
    )
    OR EXISTS (
      SELECT 1 FROM catalog_review_issue_resolution
      GROUP BY publication_id,blocker_code HAVING count(*) > 1
    )
  THEN RAISE EXCEPTION USING MESSAGE='CATALOG_ADMIN_REGION_HIERARCHY_PUBLICATION_IN_USE'; END IF;
END;
$$;

DROP TRIGGER catalog_review_issue_resolution_consistency_trigger ON catalog_review_issue_resolution;
DROP FUNCTION catalog_review_issue_resolution_consistent();

ALTER TABLE catalog_review_issue_resolution
  DROP CONSTRAINT catalog_review_issue_resolution_pkey,
  ADD PRIMARY KEY (publication_id,blocker_code);

CREATE FUNCTION catalog_review_issue_resolution_consistent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE publication catalog_review_publication%ROWTYPE;
BEGIN
  SELECT * INTO publication FROM catalog_review_publication WHERE publication_id=NEW.publication_id;
  IF publication.candidate_id IS DISTINCT FROM NEW.candidate_id
    OR publication.candidate_revision IS DISTINCT FROM NEW.candidate_revision
    OR publication.draft_revision IS DISTINCT FROM NEW.draft_revision
    OR publication.published_at IS DISTINCT FROM NEW.resolved_at
    OR publication.published_by IS DISTINCT FROM NEW.resolved_by
  THEN RAISE EXCEPTION USING MESSAGE='CATALOG_REVIEW_ISSUE_RESOLUTION_MISMATCH'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER catalog_review_issue_resolution_consistency_trigger
  BEFORE INSERT ON catalog_review_issue_resolution
  FOR EACH ROW EXECUTE FUNCTION catalog_review_issue_resolution_consistent();

DROP TRIGGER catalog_review_publication_candidate_append_only_trigger ON catalog_review_publication_candidate;
DROP TABLE catalog_review_publication_candidate;

ALTER TABLE catalog_review_publication
  DROP CONSTRAINT catalog_review_publication_reconciliation_pair_check,
  DROP COLUMN source_publication_id,
  DROP COLUMN operation_code,
  DROP COLUMN descendant_draft_count,
  DROP COLUMN draft_count,
  DROP COLUMN candidate_count,
  DROP COLUMN scope_root_region_code,
  DROP COLUMN publication_scope;

ALTER TABLE admin_region ADD CONSTRAINT admin_region_display_name_check CHECK (btrim(display_name) <> '');

DELETE FROM schema_migration WHERE version='000009_admin_region_hierarchy_publication';
COMMIT;
