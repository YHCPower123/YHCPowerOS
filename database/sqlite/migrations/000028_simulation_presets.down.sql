BEGIN;
CREATE TEMP TABLE simulation_presets_down_guard (empty INTEGER CHECK(empty=1));
INSERT INTO simulation_presets_down_guard
 SELECT CASE WHEN EXISTS(SELECT 1 FROM platform_simulation_preset_head)
  OR EXISTS(SELECT 1 FROM platform_simulation_preset_release) THEN 0 ELSE 1 END;
DROP TABLE simulation_presets_down_guard;
DROP TABLE platform_simulation_preset_head;
DROP TABLE platform_simulation_preset_release;
DELETE FROM schema_migration WHERE version='000028_simulation_presets';
COMMIT;
