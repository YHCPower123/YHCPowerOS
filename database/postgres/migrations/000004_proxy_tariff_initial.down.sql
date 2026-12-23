BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM proxy_tariff) OR EXISTS (SELECT 1 FROM proxy_tariff_rate) THEN
    RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_ROLLBACK_REQUIRES_EMPTY_TABLES';
  END IF;
END $$;
DROP TRIGGER IF EXISTS proxy_tariff_publish_guard_trigger ON catalog_release;
DROP TRIGGER IF EXISTS proxy_tariff_rate_payload_guard_trigger ON proxy_tariff_rate;
DROP TRIGGER IF EXISTS proxy_tariff_payload_guard_trigger ON proxy_tariff;
DROP TRIGGER IF EXISTS proxy_tariff_category_trigger ON proxy_tariff;
DROP FUNCTION IF EXISTS proxy_tariff_publish_guard();
DROP FUNCTION IF EXISTS proxy_tariff_assert_category();
DROP FUNCTION IF EXISTS proxy_tariff_payload_guard();
DROP TABLE IF EXISTS proxy_tariff_rate;
DROP TABLE IF EXISTS proxy_tariff;
DELETE FROM schema_migration WHERE version='000004_proxy_tariff_initial';
COMMIT;
