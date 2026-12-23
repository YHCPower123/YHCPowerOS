BEGIN;
CREATE TEMP TABLE coupled_suite_down_guard(value INTEGER NOT NULL CHECK(value=0));
INSERT INTO coupled_suite_down_guard SELECT count(*) FROM platform_coupled_parameter_suite;
INSERT INTO coupled_suite_down_guard SELECT count(*) FROM platform_simulation_preset_head WHERE coupled_suite_status IS NOT NULL;
DROP TABLE coupled_suite_down_guard;
ALTER TABLE platform_simulation_preset_head DROP COLUMN coupled_suite_status;
DROP TABLE platform_coupled_parameter_suite;
DELETE FROM schema_migration WHERE version='000034_coupled_parameter_suite';
COMMIT;
