BEGIN;
CREATE TEMP TABLE coupled_profile_migration_guard(ok INTEGER CHECK(ok=1));
INSERT INTO coupled_profile_migration_guard SELECT CASE WHEN
 (SELECT max(version) FROM schema_migration)='000031_coupled_simulation_profile'
 AND NOT EXISTS(SELECT 1 FROM platform_simulation_preset_release WHERE category_code='COUPLED_SIMULATION_PROFILE')
 AND NOT EXISTS(SELECT 1 FROM platform_simulation_preset_head WHERE category_code='COUPLED_SIMULATION_PROFILE') THEN 1 ELSE 0 END;
DROP TABLE coupled_profile_migration_guard;
CREATE TABLE platform_simulation_preset_release_legacy (
 release_id TEXT PRIMARY KEY NOT NULL,
 country_code TEXT NOT NULL CHECK(length(country_code)=2 AND country_code NOT GLOB '*[^A-Z]*'),
 category_code TEXT NOT NULL CHECK(category_code IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS')),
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
INSERT INTO platform_simulation_preset_release_legacy SELECT * FROM platform_simulation_preset_release;
DROP TABLE platform_simulation_preset_release;
ALTER TABLE platform_simulation_preset_release_legacy RENAME TO platform_simulation_preset_release;
CREATE TABLE platform_simulation_preset_head_legacy (
 country_code TEXT NOT NULL CHECK(length(country_code)=2 AND country_code NOT GLOB '*[^A-Z]*'),
 category_code TEXT NOT NULL CHECK(category_code IN ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS')),
 project_type TEXT NOT NULL CHECK(project_type IN ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE')),
 revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND 9007199254740991),
 status TEXT NOT NULL CHECK(status IN ('PUBLISHED','MISSING','STOPPED')),
 release_ids_json TEXT NOT NULL CHECK(json_valid(release_ids_json) AND json_type(release_ids_json)='array'),
 snapshot_sha256 TEXT NOT NULL CHECK(length(snapshot_sha256)=64 AND snapshot_sha256 NOT GLOB '*[^a-f0-9]*'),
 PRIMARY KEY(country_code,category_code,project_type)
);
INSERT INTO platform_simulation_preset_head_legacy SELECT * FROM platform_simulation_preset_head;
DROP TABLE platform_simulation_preset_head;
ALTER TABLE platform_simulation_preset_head_legacy RENAME TO platform_simulation_preset_head;
DELETE FROM schema_migration WHERE version='000031_coupled_simulation_profile';
COMMIT;
