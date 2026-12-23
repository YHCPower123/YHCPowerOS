CREATE TABLE weather_resource_cache (
 country_code TEXT NOT NULL, region_object_id TEXT NOT NULL, source_year INTEGER NOT NULL,
 resource_version TEXT NOT NULL CHECK(length(resource_version)=64), artifact_sha256 TEXT NOT NULL CHECK(length(artifact_sha256)=64),
 metadata_json TEXT NOT NULL CHECK(json_valid(metadata_json)), canonical_metadata_json TEXT NOT NULL,
 PRIMARY KEY(country_code,region_object_id,source_year,resource_version)
);
CREATE INDEX weather_resource_cache_artifact ON weather_resource_cache(artifact_sha256);
CREATE TABLE weather_resource_distribution (
 country_code TEXT NOT NULL, source_year INTEGER NOT NULL, relation_business_month TEXT NOT NULL, revision INTEGER NOT NULL,
 manifest_json TEXT NOT NULL CHECK(json_valid(manifest_json)), PRIMARY KEY(country_code,source_year,relation_business_month)
);
INSERT INTO schema_migration(version) VALUES('000012_weather_resource_cache');
