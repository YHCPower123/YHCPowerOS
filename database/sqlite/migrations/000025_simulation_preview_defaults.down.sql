BEGIN;
-- Refuse to remove installed defaults. Personal and old threshold tables stay intact.
CREATE TEMP TABLE simulation_defaults_down_guard (empty INTEGER CHECK(empty=1));
INSERT INTO simulation_defaults_down_guard SELECT CASE WHEN EXISTS(SELECT 1 FROM platform_simulation_preview_default) THEN 0 ELSE 1 END;
DROP TABLE simulation_defaults_down_guard;
DROP TABLE platform_simulation_preview_default;
DELETE FROM schema_migration WHERE version='000025_simulation_preview_defaults';
COMMIT;
