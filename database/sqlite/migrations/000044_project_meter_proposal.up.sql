BEGIN;
CREATE TABLE project_meter_proposal (
  proposal_id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES project(project_id),
  number INTEGER NOT NULL CHECK(number BETWEEN 1 AND 9007199254740991),
  adopted_at TEXT NOT NULL,
  basis TEXT NOT NULL CHECK(basis IN ('INVESTOR','MARKET')),
  sources_json TEXT NOT NULL CHECK(json_valid(sources_json) AND json_type(sources_json)='array' AND json_array_length(sources_json)>1),
  display_json TEXT NOT NULL CHECK(json_valid(display_json) AND json_type(display_json)='array'),
  settings_json TEXT NOT NULL CHECK(json_valid(settings_json) AND json_type(settings_json)='object'),
  UNIQUE(project_id, number),
  UNIQUE(project_id, sources_json)
);
CREATE TRIGGER project_meter_proposal_no_update BEFORE UPDATE ON project_meter_proposal
BEGIN SELECT RAISE(ABORT,'PROJECT_PROPOSAL_IMMUTABLE'); END;
CREATE TRIGGER project_meter_proposal_no_delete BEFORE DELETE ON project_meter_proposal
BEGIN SELECT RAISE(ABORT,'PROJECT_PROPOSAL_IMMUTABLE'); END;
INSERT INTO schema_migration(version) VALUES('000044_project_meter_proposal');
COMMIT;
