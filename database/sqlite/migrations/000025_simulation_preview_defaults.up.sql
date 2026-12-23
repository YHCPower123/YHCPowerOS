BEGIN;
-- Explicitly installed model preview defaults only; no seeded or personal values.
CREATE TABLE platform_simulation_preview_default (
 model_code TEXT PRIMARY KEY NOT NULL CHECK(model_code IN ('PV','STORAGE')),
 revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND 9007199254740991),
 defaults_json TEXT NOT NULL CHECK(json_valid(defaults_json) AND json_type(defaults_json)='object')
);
INSERT INTO schema_migration(version) VALUES('000025_simulation_preview_defaults');
COMMIT;
