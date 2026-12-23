-- Internal mutable Project Working Data: last successful generation, not Run/Ledger history.
-- No legacy backfill. Meter deletion retains its old result as stale; project deletion cascades.
BEGIN IMMEDIATE;
CREATE TABLE project_meter_load_result (
 project_id TEXT NOT NULL REFERENCES project(project_id) ON DELETE CASCADE,
 meter_id TEXT NOT NULL CHECK(length(trim(meter_id))>0),
 source_revision INTEGER NOT NULL CHECK(source_revision>0),
 source_state_hash TEXT NOT NULL CHECK(length(source_state_hash)=64),
 algorithm_version TEXT NOT NULL CHECK(length(trim(algorithm_version))>0),
 result_json TEXT NOT NULL CHECK(json_valid(result_json)),
 result_hash TEXT NOT NULL CHECK(length(result_hash)=64),
 PRIMARY KEY(project_id,meter_id)
);
INSERT INTO schema_migration(version) VALUES('000015_project_meter_load_result');
COMMIT;
