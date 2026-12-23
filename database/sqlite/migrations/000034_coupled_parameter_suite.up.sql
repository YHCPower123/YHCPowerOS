BEGIN;
CREATE TABLE platform_coupled_parameter_suite(
 release_id TEXT PRIMARY KEY REFERENCES platform_simulation_preset_release(release_id),
 country_code TEXT NOT NULL,project_type TEXT NOT NULL CHECK(project_type IN ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE')),
 payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
 suite_sha256 TEXT NOT NULL CHECK(length(suite_sha256)=64)
);
ALTER TABLE platform_simulation_preset_head ADD COLUMN coupled_suite_status TEXT
 CHECK(coupled_suite_status IS NULL OR category_code='COUPLED_SIMULATION_PROFILE' AND coupled_suite_status IN ('PUBLISHED','MISSING','STOPPED','REMOVED','LEGACY_ONLY'));
INSERT INTO schema_migration(version) VALUES('000034_coupled_parameter_suite');
COMMIT;
