BEGIN;

-- A workbook row can have later human-reviewed catalog revisions. The
-- original workbook identity stays attached to every revision, while the
-- published release ID is never rewritten.
ALTER TABLE proxy_tariff_v22_detail
  DROP CONSTRAINT proxy_tariff_v22_sheet_row_uk,
  ADD COLUMN base_release_id uuid NULL REFERENCES catalog_release(release_id),
  ADD COLUMN draft_revision integer NOT NULL DEFAULT 1 CHECK (draft_revision >= 1);

CREATE INDEX proxy_tariff_v22_base_release_idx
  ON proxy_tariff_v22_detail(base_release_id) WHERE base_release_id IS NOT NULL;

INSERT INTO schema_migration(version) VALUES ('000015_proxy_tariff_v22_revisions');
COMMIT;
