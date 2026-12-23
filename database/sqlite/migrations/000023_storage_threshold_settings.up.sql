BEGIN;
-- A replica of the one platform default, never a local hardcoded policy.
CREATE TABLE platform_storage_threshold_default (
 singleton INTEGER PRIMARY KEY NOT NULL CHECK(singleton=1),
 revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 record_json TEXT NOT NULL CHECK(json_valid(record_json))
);
-- Exact personal Working Data. Native assigns the real account UUID or LOCAL.
-- Context includes country, province, price area, scope and full classification.
CREATE TABLE personal_storage_threshold (
 owner_id TEXT NOT NULL CHECK(length(owner_id)>0),
 context_key TEXT NOT NULL CHECK(json_valid(context_key)),
 revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 value_json TEXT NOT NULL CHECK(json_valid(value_json)),
 PRIMARY KEY(owner_id,context_key)
);
INSERT INTO schema_migration(version) VALUES('000023_storage_threshold_settings');
COMMIT;
