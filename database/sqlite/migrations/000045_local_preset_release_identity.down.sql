BEGIN;
-- An old client can keep reading the upgraded cache. Do not remove immutable
-- releases to force the old uniqueness rule if a downgrade is requested.
CREATE TEMP TABLE preset_release_migration_guard(ok INTEGER CHECK(ok=1));
INSERT INTO preset_release_migration_guard
 SELECT CASE WHEN (SELECT max(version) FROM schema_migration)='000045_local_preset_release_identity'
  AND NOT EXISTS (
   SELECT 1 FROM platform_simulation_preset_release
   GROUP BY country_code,category_code,preset_key,version HAVING COUNT(*)>1
  ) THEN 1 ELSE 0 END;
DROP TABLE preset_release_migration_guard;
-- Keep immutable release IDs and suite references while rekeying release versions.
CREATE TEMP TABLE preset_release_suite_copy AS SELECT * FROM platform_coupled_parameter_suite;
DROP TABLE platform_coupled_parameter_suite;
CREATE TABLE platform_simulation_preset_release_rekey (
 release_id TEXT PRIMARY KEY NOT NULL,
 country_code TEXT NOT NULL CHECK(length(country_code)=2 AND country_code NOT GLOB '*[^A-Z]*'),
 category_code TEXT NOT NULL CHECK(category_code IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE','DATA_RECOGNITION_PLUGIN','FINANCIAL_CALCULATION_PLUGIN','OPTIMIZATION_ANALYSIS_PLUGIN')),
 preset_key TEXT NOT NULL CHECK(length(trim(preset_key)) BETWEEN 1 AND 160),
 object_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
 content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64 AND content_sha256 NOT GLOB '*[^a-f0-9]*'),
 record_json TEXT NOT NULL CHECK(json_valid(record_json) AND json_type(record_json)='object'
  AND json_extract(record_json,'$.releaseId') IS release_id
  AND json_extract(record_json,'$.countryCode') IS country_code
  AND json_extract(record_json,'$.category') IS category_code
  AND json_extract(record_json,'$.presetKey') IS preset_key
  AND json_extract(record_json,'$.objectId') IS object_id
  AND json_type(record_json,'$.version') IS 'integer'
  AND json_extract(record_json,'$.version') IS version
  AND json_extract(record_json,'$.contentSha256') IS content_sha256),
 UNIQUE(country_code,category_code,preset_key,version)
);
INSERT INTO platform_simulation_preset_release_rekey SELECT * FROM platform_simulation_preset_release;
DROP TABLE platform_simulation_preset_release;
ALTER TABLE platform_simulation_preset_release_rekey RENAME TO platform_simulation_preset_release;
CREATE TABLE platform_coupled_parameter_suite(
 release_id TEXT PRIMARY KEY REFERENCES platform_simulation_preset_release(release_id),
 country_code TEXT NOT NULL,project_type TEXT NOT NULL CHECK(project_type IN ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE')),
 payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
 suite_sha256 TEXT NOT NULL CHECK(length(suite_sha256)=64)
);
INSERT INTO platform_coupled_parameter_suite SELECT * FROM preset_release_suite_copy;
DROP TABLE preset_release_suite_copy;
CREATE TEMP TABLE preset_release_fk_guard(ok INTEGER CHECK(ok=1));
INSERT INTO preset_release_fk_guard SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check) THEN 1 ELSE 0 END;
DROP TABLE preset_release_fk_guard;
DELETE FROM schema_migration WHERE version='000045_local_preset_release_identity';
COMMIT;
