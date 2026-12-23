BEGIN;
CREATE TEMP TABLE home_ai_answer_rollback_guard (answer_count INTEGER CHECK(answer_count = 0));
INSERT INTO home_ai_answer_rollback_guard SELECT COUNT(*) FROM home_ai_answer;
DROP TABLE home_ai_answer_rollback_guard;
DROP TABLE home_ai_answer;
DELETE FROM schema_migration WHERE version = '000042_home_ai_answer';
COMMIT;
