BEGIN;
-- Read-only platform replica, country-scoped. No product/private/project rewrite.
CREATE TABLE platform_scene_method_state (
 country_code TEXT PRIMARY KEY NOT NULL CHECK(country_code IN ('CN','VN')),
 revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND 9007199254740991),
 installed INTEGER NOT NULL CHECK(installed IN (0,1)),
 support TEXT NOT NULL CHECK(support IN ('SUPPORTED','UNSUPPORTED'))
);
CREATE TABLE platform_scene_method (
 country_code TEXT NOT NULL CHECK(country_code IN ('CN','VN')),
 scene_id TEXT NOT NULL,
 distribution_revision INTEGER NOT NULL CHECK(distribution_revision BETWEEN 1 AND 9007199254740991),
 record_json TEXT NOT NULL CHECK(json_valid(record_json)),
 PRIMARY KEY(country_code,scene_id),
 FOREIGN KEY(country_code) REFERENCES platform_scene_method_state(country_code)
);
INSERT INTO schema_migration(version) VALUES('000022_scene_methods');
COMMIT;
