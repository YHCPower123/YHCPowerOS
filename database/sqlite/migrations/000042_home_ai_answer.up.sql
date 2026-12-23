BEGIN;

CREATE TABLE home_ai_answer (
  turn_id INTEGER PRIMARY KEY REFERENCES home_conversation_turn(turn_id) ON DELETE CASCADE,
  response TEXT CHECK(length(response) BETWEEN 2 AND 65536)
);

INSERT INTO schema_migration(version) VALUES('000042_home_ai_answer');
COMMIT;
