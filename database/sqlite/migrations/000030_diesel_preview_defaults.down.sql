BEGIN;
CREATE TEMP TABLE diesel_defaults_down_guard (empty INTEGER CHECK(empty=1));
INSERT INTO diesel_defaults_down_guard
 SELECT CASE WHEN EXISTS(SELECT 1 FROM platform_simulation_preview_default WHERE model_code='DIESEL') THEN 0 ELSE 1 END;
DROP TABLE diesel_defaults_down_guard;
CREATE TABLE platform_simulation_preview_default_diesel_migrate (
 model_code TEXT PRIMARY KEY NOT NULL CHECK(model_code IN ('PV','STORAGE','WIND','CHARGING')),
 revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND 9007199254740991),
 defaults_json TEXT NOT NULL CHECK(json_valid(defaults_json) AND json_type(defaults_json)='object')
);
INSERT INTO platform_simulation_preview_default_diesel_migrate
 SELECT model_code,revision,defaults_json FROM platform_simulation_preview_default;
DROP TABLE platform_simulation_preview_default;
ALTER TABLE platform_simulation_preview_default_diesel_migrate RENAME TO platform_simulation_preview_default;
DELETE FROM schema_migration WHERE version='000030_diesel_preview_defaults';
COMMIT;
