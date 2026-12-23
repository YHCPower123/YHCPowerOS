-- Internal Working Data: distinguish old absent multipliers from damaged new values.
-- Never backfill or sample during migration. New creation stores values atomically.
BEGIN IMMEDIATE;
ALTER TABLE project_load_initialization ADD COLUMN monthly_multipliers_required INTEGER NOT NULL DEFAULT 0 CHECK(monthly_multipliers_required IN (0,1));
INSERT INTO schema_migration(version) VALUES('000016_project_load_monthly_multipliers');
COMMIT;
