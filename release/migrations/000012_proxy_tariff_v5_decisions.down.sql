BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM proxy_tariff_v5_decision)
     OR EXISTS (SELECT 1 FROM proxy_tariff_v5_key_publication)
     OR EXISTS (SELECT 1 FROM proxy_tariff_v3 WHERE cardinality(pending_component_codes) > 0) THEN
    RAISE EXCEPTION 'V5 tariff decisions or pending formal components exist; refusing destructive downgrade';
  END IF;
END;
$$;
DROP TABLE proxy_tariff_v5_decision;
DROP TABLE proxy_tariff_v5_key_publication;
ALTER TABLE proxy_tariff_v3 DROP COLUMN pending_component_codes;
DELETE FROM schema_migration WHERE version='000012_proxy_tariff_v5_decisions';
COMMIT;
