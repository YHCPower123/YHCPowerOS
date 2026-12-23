BEGIN;

CREATE TABLE home_conversation_turn (
  turn_id INTEGER PRIMARY KEY,
  owner_key TEXT NOT NULL,
  message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 2000)
);
CREATE INDEX home_conversation_owner_turn ON home_conversation_turn(owner_key, turn_id DESC);

INSERT INTO schema_migration(version) VALUES('000041_home_conversation');
COMMIT;
