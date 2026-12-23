BEGIN;
CREATE TABLE desktop_conversation_draft (
  conversation_key TEXT PRIMARY KEY NOT NULL,
  draft_text TEXT NOT NULL CHECK(length(draft_text) BETWEEN 1 AND 2000)
);
INSERT INTO schema_migration(version) VALUES('000048_desktop_conversation_draft');
COMMIT;
