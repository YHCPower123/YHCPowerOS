BEGIN;
DROP INDEX proxy_tariff_v22_base_release_idx;
ALTER TABLE proxy_tariff_v22_detail
  DROP COLUMN base_release_id,
  DROP COLUMN draft_revision,
  ADD CONSTRAINT proxy_tariff_v22_sheet_row_uk UNIQUE (workbook_sha256,sheet_row);
DELETE FROM schema_migration WHERE version='000015_proxy_tariff_v22_revisions';
COMMIT;
