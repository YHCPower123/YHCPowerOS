PRAGMA foreign_keys = ON;
BEGIN;

-- Evolve the existing platform owner: a month no longer requires a national package.
-- Original cached values are copied, not re-banded; conflicting old identities fail atomically.
ALTER TABLE platform_spot_month RENAME TO platform_spot_month_before019;
ALTER TABLE platform_spot_hour RENAME TO platform_spot_hour_before019;
CREATE TABLE platform_spot_month (
  scope_key TEXT NOT NULL CHECK (json_valid(scope_key)),
  package_id TEXT,
  node_id TEXT NOT NULL,
  business_month TEXT NOT NULL CHECK (length(business_month)=7),
  release_id TEXT NOT NULL,
  country_code TEXT NOT NULL CHECK (length(country_code)=2 AND json_extract(scope_key,'$.countryCode')=country_code),
  region_object_id TEXT NOT NULL,
  record_json TEXT NOT NULL CHECK (json_valid(record_json) AND json_type(record_json,'$.data.hourly') IS NULL),
  PRIMARY KEY (scope_key,node_id,business_month),
  UNIQUE (scope_key,release_id)
);
CREATE INDEX platform_spot_scope_region_month ON platform_spot_month(scope_key,region_object_id,business_month);
CREATE TABLE platform_spot_hour (
  scope_key TEXT NOT NULL,
  package_id TEXT,
  node_id TEXT NOT NULL,
  business_month TEXT NOT NULL,
  timestamp TEXT NOT NULL CHECK (length(timestamp)=19 AND substr(timestamp,1,7)=business_month),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  PRIMARY KEY (scope_key,node_id,business_month,timestamp),
  FOREIGN KEY (scope_key,node_id,business_month) REFERENCES platform_spot_month(scope_key,node_id,business_month) ON DELETE CASCADE
);
INSERT INTO platform_spot_month
SELECT json_object('countryCode',country_code,'ownerOemId',json_extract(record_json,'$.release.ownerOemId'),'scopeType',json_extract(record_json,'$.release.scopeType')),
       package_id,node_id,business_month,release_id,country_code,region_object_id,record_json
FROM platform_spot_month_before019;
INSERT INTO platform_spot_hour
SELECT m.scope_key,h.package_id,h.node_id,h.business_month,h.timestamp,h.payload_json
FROM platform_spot_hour_before019 h JOIN platform_spot_month m
  ON m.package_id=h.package_id AND m.node_id=h.node_id AND m.business_month=h.business_month;
DROP TABLE platform_spot_hour_before019;
DROP TABLE platform_spot_month_before019;

-- Navigation stores identity/ETag only, never a second copy of prices or summary values.
CREATE TABLE platform_spot_navigation (
  scope_key TEXT NOT NULL CHECK (json_valid(scope_key)),
  selected_region_id TEXT NOT NULL,
  region_ids_json TEXT NOT NULL CHECK (json_valid(region_ids_json)),
  etag TEXT NOT NULL,
  PRIMARY KEY (scope_key,selected_region_id)
);
-- Known deletion identities prevent replay of retired packages; no price body is retained.
CREATE TABLE platform_spot_removed_node (
  scope_key TEXT NOT NULL CHECK (json_valid(scope_key)),
  node_id TEXT NOT NULL,
  PRIMARY KEY (scope_key,node_id)
);
INSERT INTO schema_migration(version) VALUES ('000019_spot_price_cache');
COMMIT;
