BEGIN IMMEDIATE;
CREATE TABLE personal_load_configuration (
  configuration_id TEXT PRIMARY KEY NOT NULL,
  country_code TEXT NOT NULL CHECK(length(country_code)=2),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 120),
  revision INTEGER NOT NULL CHECK(revision>0),
  source_policy_id TEXT NOT NULL,
  current_json TEXT NOT NULL,
  current_hash TEXT NOT NULL CHECK(length(current_hash)=64)
);
CREATE TABLE load_configuration_default (
  country_code TEXT PRIMARY KEY NOT NULL CHECK(length(country_code)=2),
  display_name TEXT NOT NULL,
  current_json TEXT NOT NULL,
  current_hash TEXT NOT NULL CHECK(length(current_hash)=64)
);
INSERT INTO schema_migration(version) VALUES('000017_personal_load_configuration');
COMMIT;
