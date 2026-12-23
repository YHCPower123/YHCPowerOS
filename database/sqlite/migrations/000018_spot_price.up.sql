PRAGMA foreign_keys = ON;
BEGIN;

-- Hourly originals have one local owner; summaries are precomputed on import.
-- Never copy personal data into the platform replica or send it to a server.
CREATE TABLE platform_spot_month (
  package_id TEXT NOT NULL REFERENCES platform_catalog_package(package_id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  business_month TEXT NOT NULL CHECK (length(business_month)=7),
  release_id TEXT NOT NULL,
  country_code TEXT NOT NULL CHECK (length(country_code)=2),
  region_object_id TEXT NOT NULL,
  record_json TEXT NOT NULL CHECK (json_valid(record_json) AND json_type(record_json,'$.data.hourly') IS NULL),
  PRIMARY KEY (package_id,node_id,business_month),
  UNIQUE (package_id,release_id)
);
CREATE INDEX platform_spot_region_month ON platform_spot_month(package_id,country_code,region_object_id,business_month);
CREATE TABLE platform_spot_hour (
  package_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  business_month TEXT NOT NULL,
  timestamp TEXT NOT NULL CHECK (length(timestamp)=19 AND substr(timestamp,1,7)=business_month),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  PRIMARY KEY (package_id,node_id,business_month,timestamp),
  FOREIGN KEY (package_id,node_id,business_month) REFERENCES platform_spot_month(package_id,node_id,business_month) ON DELETE CASCADE
);
CREATE TABLE personal_spot_node (
  node_id TEXT PRIMARY KEY NOT NULL,
  country_code TEXT NOT NULL CHECK (length(country_code)=2),
  region_object_id TEXT NOT NULL,
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 200),
  metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json))
);
CREATE INDEX personal_spot_region ON personal_spot_node(country_code,region_object_id);
CREATE TABLE personal_spot_month (
  node_id TEXT NOT NULL REFERENCES personal_spot_node(node_id) ON DELETE CASCADE,
  business_month TEXT NOT NULL CHECK (length(business_month)=7),
  data_json TEXT NOT NULL CHECK (json_valid(data_json) AND json_type(data_json,'$.hourly') IS NULL),
  PRIMARY KEY (node_id,business_month)
);
CREATE TABLE personal_spot_hour (
  node_id TEXT NOT NULL,
  business_month TEXT NOT NULL,
  timestamp TEXT NOT NULL CHECK (length(timestamp)=19 AND substr(timestamp,1,7)=business_month),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  PRIMARY KEY (node_id,business_month,timestamp),
  FOREIGN KEY (node_id,business_month) REFERENCES personal_spot_month(node_id,business_month) ON DELETE CASCADE
);

INSERT INTO schema_migration(version) VALUES ('000018_spot_price');
COMMIT;
