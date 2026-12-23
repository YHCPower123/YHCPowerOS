BEGIN;
-- Refuse a destructive rollback once any saved project depends on this store.
CREATE TEMP TABLE project_payload_rollback_guard (empty INTEGER CHECK(empty=1));
INSERT INTO project_payload_rollback_guard SELECT CASE WHEN EXISTS(SELECT 1 FROM project_payload_block) THEN 0 ELSE 1 END;
DROP TABLE project_payload_rollback_guard;
DROP TRIGGER project_payload_block_no_update;
DROP TRIGGER project_payload_block_no_delete;
DROP TABLE project_payload_block;
DELETE FROM schema_migration WHERE version='000035_project_payload_block';
COMMIT;
