BEGIN;
-- Read-only replica of published owner DTOs. No personal/project values here.
CREATE TABLE platform_wind_parameter (
 country_code TEXT NOT NULL CHECK(length(country_code)=2 AND country_code GLOB '[A-Z][A-Z]'),
 parameter_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('REGIONAL','PROFILE','CURVE')),
 region_object_id TEXT,
 product_id TEXT,
 record_revision INTEGER NOT NULL CHECK(record_revision BETWEEN 1 AND 9007199254740991),
 record_json TEXT NOT NULL CHECK(json_valid(record_json) AND json_type(record_json)='object'
  AND json_extract(record_json,'$.countryCode')=country_code
  AND json_extract(record_json,'$.parameterId')=parameter_id
  AND json_extract(record_json,'$.revision')=record_revision
  AND json_extract(record_json,'$.status')='PUBLISHED'
  AND json_extract(record_json,'$.configuration.kind')=kind),
 PRIMARY KEY(country_code,parameter_id),
 CHECK((kind='REGIONAL' AND region_object_id IS NOT NULL AND product_id IS NULL)
    OR (kind IN ('PROFILE','CURVE') AND product_id IS NOT NULL AND region_object_id IS NULL))
);
CREATE INDEX platform_wind_region ON platform_wind_parameter(country_code,region_object_id)
 WHERE kind='REGIONAL';
CREATE INDEX platform_wind_product ON platform_wind_parameter(country_code,product_id,kind);
CREATE TABLE platform_wind_parameter_head (
 country_code TEXT PRIMARY KEY NOT NULL CHECK(length(country_code)=2 AND country_code GLOB '[A-Z][A-Z]'),
 wind_revision INTEGER NOT NULL CHECK(wind_revision BETWEEN 0 AND 9007199254740991)
);
INSERT INTO schema_migration(version) VALUES('000026_wind_parameters');
COMMIT;
