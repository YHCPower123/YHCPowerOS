BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM proxy_tariff_rate_v3 WHERE energy_price < 0) THEN
    RAISE EXCEPTION 'Signed v3 proxy rates exist; refusing destructive downgrade';
  END IF;
END;
$$;

ALTER TABLE proxy_tariff_rate_v3
  ADD CONSTRAINT proxy_tariff_rate_v3_energy_price_check CHECK (energy_price >= 0);

DELETE FROM schema_migration WHERE version='000013_proxy_tariff_v3_signed_rate';
COMMIT;
