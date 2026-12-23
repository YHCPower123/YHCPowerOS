PRAGMA foreign_keys = ON;
BEGIN;
-- Read-only platform metadata/cache; existing project scene DTO/table stays unchanged.
CREATE TABLE platform_scene_reference (
 base_scene_id TEXT PRIMARY KEY NOT NULL,
 reference_json TEXT NOT NULL CHECK(json_valid(reference_json))
);
CREATE TABLE platform_scene_configuration (
 configuration_id TEXT PRIMARY KEY NOT NULL,
 base_scene_id TEXT NOT NULL,model_code TEXT NOT NULL,primary_class TEXT,name TEXT NOT NULL,
 record_json TEXT NOT NULL CHECK(json_valid(record_json) AND json_extract(record_json,'$.status')='PUBLISHED')
);
CREATE INDEX platform_scene_configuration_filter ON platform_scene_configuration(model_code,primary_class,base_scene_id,configuration_id);
-- This metadata cache has its own install marker, so an old product/scene cache head
-- cannot falsely mean newly added configuration metadata was already downloaded.
CREATE TABLE platform_scene_configuration_head (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 revision INTEGER NOT NULL CHECK(revision>=0),installed INTEGER NOT NULL CHECK(installed IN (0,1))
);
INSERT INTO platform_scene_configuration_head VALUES(1,0,0);
CREATE TABLE scene_private_sync_head (owner_key TEXT PRIMARY KEY NOT NULL,revision INTEGER NOT NULL CHECK(revision>=0));
CREATE TABLE personal_scene_configuration (
 owner_key TEXT NOT NULL,configuration_id TEXT NOT NULL,local_revision INTEGER NOT NULL CHECK(local_revision>0),
 base_scene_id TEXT NOT NULL,model_code TEXT NOT NULL,primary_class TEXT,name TEXT NOT NULL,
 record_json TEXT CHECK(record_json IS NULL OR json_valid(record_json)),
 deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),pending INTEGER NOT NULL DEFAULT 0 CHECK(pending IN (0,1)),
 remote_revision INTEGER CHECK(remote_revision>0),conflict_json TEXT CHECK(conflict_json IS NULL OR json_valid(conflict_json)),
 upload_attempted INTEGER NOT NULL DEFAULT 0 CHECK(upload_attempted IN (0,1)),
 PRIMARY KEY(owner_key,configuration_id),
 CHECK((deleted=1 AND record_json IS NULL) OR (deleted=0 AND record_json IS NOT NULL))
);
CREATE INDEX personal_scene_configuration_filter ON personal_scene_configuration(owner_key,deleted,model_code,primary_class,base_scene_id,configuration_id);
CREATE INDEX personal_scene_configuration_queue ON personal_scene_configuration(owner_key,pending,configuration_id);
INSERT INTO schema_migration(version) VALUES('000024_scene_configuration_private');
COMMIT;
