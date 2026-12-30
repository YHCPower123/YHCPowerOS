BEGIN;
DROP INDEX proxy_tariff_v22_area_month_idx;
DROP TABLE proxy_tariff_v22_detail;
DELETE FROM schema_migration WHERE version='000014_proxy_tariff_v22_detail';
COMMIT;
