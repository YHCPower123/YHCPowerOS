BEGIN;

-- V5 includes signed proxy-price adjustments. This changes only the v3 rate
-- table; v1/v2 tariff contracts and capacity/demand fee constraints stay intact.
ALTER TABLE proxy_tariff_rate_v3
  DROP CONSTRAINT proxy_tariff_rate_v3_energy_price_check;

INSERT INTO schema_migration(version) VALUES ('000013_proxy_tariff_v3_signed_rate');
COMMIT;
