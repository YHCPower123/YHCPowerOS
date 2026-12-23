BEGIN;
CREATE TEMP TABLE require_empty_conversation_draft (count INTEGER CHECK(count=0));
INSERT INTO require_empty_conversation_draft SELECT count(*) FROM desktop_conversation_draft;
DROP TABLE require_empty_conversation_draft;
DROP TABLE desktop_conversation_draft;
DELETE FROM schema_migration WHERE version='000048_desktop_conversation_draft';
COMMIT;
