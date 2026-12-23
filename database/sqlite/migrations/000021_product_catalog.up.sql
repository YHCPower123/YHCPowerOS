PRAGMA foreign_keys = ON;
BEGIN;
-- Additive, owned product state only. No existing project or tariff row is rewritten.
CREATE TABLE platform_product_current (
 product_id TEXT PRIMARY KEY NOT NULL,
 category TEXT NOT NULL CHECK(category IN ('PV_MODULE','PV_INVERTER','WIND','STORAGE','CHARGING','DIESEL','TRANSFORMER','MATERIAL')),
 subcategory TEXT NOT NULL,brand TEXT NOT NULL,name TEXT NOT NULL,model TEXT NOT NULL,
 record_json TEXT NOT NULL CHECK(json_valid(record_json) AND json_extract(record_json,'$.status')='PUBLISHED')
);
CREATE INDEX platform_product_filter ON platform_product_current(category,subcategory,brand,name,product_id);
CREATE TABLE platform_product_scene (scene_id TEXT PRIMARY KEY NOT NULL,record_json TEXT NOT NULL CHECK(json_valid(record_json)));
CREATE TABLE product_catalog_head (singleton INTEGER PRIMARY KEY CHECK(singleton=1),product_revision INTEGER NOT NULL CHECK(product_revision>=0),scene_revision INTEGER NOT NULL CHECK(scene_revision>=0),installed INTEGER NOT NULL DEFAULT 0 CHECK(installed IN (0,1)));
INSERT INTO product_catalog_head(singleton,product_revision,scene_revision) VALUES(1,0,0);
CREATE TABLE personal_product (
 owner_key TEXT NOT NULL,product_id TEXT NOT NULL,local_revision INTEGER NOT NULL CHECK(local_revision>0),
 category TEXT NOT NULL,subcategory TEXT NOT NULL,brand TEXT NOT NULL,name TEXT NOT NULL,model TEXT NOT NULL,
 record_json TEXT CHECK(record_json IS NULL OR json_valid(record_json)),
 deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),pending INTEGER NOT NULL DEFAULT 0 CHECK(pending IN (0,1)),
 remote_revision INTEGER CHECK(remote_revision>0),conflict_json TEXT CHECK(conflict_json IS NULL OR json_valid(conflict_json)),
 -- Durable before network PUT: a missing acknowledgement is not proof of no remote asset.
 upload_attempted INTEGER NOT NULL DEFAULT 0 CHECK(upload_attempted IN (0,1)),
 PRIMARY KEY(owner_key,product_id),CHECK((deleted=1 AND record_json IS NULL) OR (deleted=0 AND record_json IS NOT NULL))
);
CREATE INDEX personal_product_filter ON personal_product(owner_key,deleted,category,subcategory,brand,name,product_id);
CREATE INDEX personal_product_queue ON personal_product(owner_key,pending,product_id);
CREATE TABLE product_private_sync_head (owner_key TEXT PRIMARY KEY NOT NULL,revision INTEGER NOT NULL CHECK(revision>=0));
-- Last server-verified account metadata is only an offline local partition selector.
-- It is never a server identity proof; no password, activation token or session token.
CREATE TABLE product_account_local (singleton INTEGER PRIMARY KEY CHECK(singleton=1),user_json TEXT NOT NULL CHECK(json_valid(user_json)));
INSERT INTO schema_migration(version) VALUES('000021_product_catalog');
COMMIT;
