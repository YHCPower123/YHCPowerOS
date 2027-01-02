BEGIN;
CREATE TABLE assistant_document (
  owner_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('conversation','entry','memory','setting')),
  scope TEXT NOT NULL CHECK(length(scope) <= 200),
  document_id TEXT NOT NULL CHECK(length(document_id) BETWEEN 1 AND 200),
  body TEXT NOT NULL CHECK(json_valid(body) AND length(body) <= 400000),
  place INTEGER NOT NULL,
  PRIMARY KEY(owner_key, kind, scope, document_id)
);
INSERT INTO schema_migration(version) VALUES('000049_assistant_document');
COMMIT;
