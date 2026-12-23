BEGIN;
CREATE TEMP TABLE home_conversation_down_guard(value INTEGER);
CREATE TEMP TRIGGER home_conversation_down_nonempty BEFORE INSERT ON home_conversation_down_guard
WHEN EXISTS(SELECT 1 FROM home_conversation_turn)
BEGIN SELECT RAISE(ROLLBACK,'HOME_CONVERSATION_NOT_EMPTY'); END;
INSERT INTO home_conversation_down_guard VALUES(1);
DROP TRIGGER home_conversation_down_nonempty;
DROP TABLE home_conversation_down_guard;
DROP TABLE home_conversation_turn;
DELETE FROM schema_migration WHERE version='000041_home_conversation';
COMMIT;
