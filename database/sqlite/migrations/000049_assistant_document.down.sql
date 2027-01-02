BEGIN;
CREATE TEMP TABLE require_empty_assistant_document (count INTEGER CHECK(count=0));
INSERT INTO require_empty_assistant_document SELECT count(*) FROM assistant_document;
DROP TABLE require_empty_assistant_document;
DROP TABLE assistant_document;
DELETE FROM schema_migration WHERE version='000049_assistant_document';
COMMIT;
