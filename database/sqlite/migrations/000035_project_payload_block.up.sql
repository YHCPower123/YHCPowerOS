BEGIN;
CREATE TABLE project_payload_block (
 block_id TEXT PRIMARY KEY NOT NULL CHECK(length(block_id)=64 AND block_id NOT GLOB '*[^0-9a-f]*'),
 encoding TEXT NOT NULL CHECK(encoding IN ('tree-v1','json-array-v1','columns-v1')),
 decoded_bytes INTEGER NOT NULL CHECK(decoded_bytes>=0 AND decoded_bytes<=268435456),
 payload BLOB NOT NULL CHECK(typeof(payload)='blob' AND length(payload)<=268435456),
 payload_sha256 TEXT NOT NULL CHECK(length(payload_sha256)=64 AND payload_sha256 NOT GLOB '*[^0-9a-f]*')
);
CREATE TRIGGER project_payload_block_no_update BEFORE UPDATE ON project_payload_block
BEGIN SELECT RAISE(ABORT,'PROJECT_PAYLOAD_BLOCK_IMMUTABLE'); END;
CREATE TRIGGER project_payload_block_no_delete BEFORE DELETE ON project_payload_block
BEGIN SELECT RAISE(ABORT,'PROJECT_PAYLOAD_BLOCK_IMMUTABLE'); END;
INSERT INTO schema_migration(version) VALUES('000035_project_payload_block');
COMMIT;
