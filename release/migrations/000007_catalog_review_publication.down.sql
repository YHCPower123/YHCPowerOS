BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM catalog_review_publication)
    OR EXISTS (SELECT 1 FROM tou_plan_v2)
    OR EXISTS (SELECT 1 FROM proxy_tariff_v2)
  THEN RAISE EXCEPTION USING MESSAGE='CATALOG_REVIEW_PUBLICATION_NOT_EMPTY'; END IF;
END;
$$;

DROP TRIGGER catalog_v2_publish_guard_trigger ON catalog_release;
DROP FUNCTION catalog_v2_publish_guard();
DROP TRIGGER catalog_review_publication_release_append_only_trigger ON catalog_review_publication_release;
DROP TABLE IF EXISTS catalog_review_issue_resolution;
DROP FUNCTION IF EXISTS catalog_review_issue_resolution_consistent();
DROP TRIGGER catalog_review_publication_append_only_trigger ON catalog_review_publication;
DROP FUNCTION catalog_review_publication_append_only();
DROP TRIGGER proxy_tariff_component_v2_payload_guard ON proxy_tariff_component_v2;
DROP TRIGGER proxy_tariff_rate_v2_payload_guard ON proxy_tariff_rate_v2;
DROP TRIGGER proxy_tariff_v2_payload_guard ON proxy_tariff_v2;
DROP TRIGGER tou_period_v2_payload_guard ON tou_period_v2;
DROP TRIGGER tou_plan_v2_payload_guard ON tou_plan_v2;
DROP FUNCTION catalog_v2_payload_guard();

DROP TABLE catalog_review_publication_release;
DROP TABLE catalog_review_publication;
DROP TABLE proxy_tariff_component_v2;
DROP TABLE proxy_tariff_rate_v2;
DROP TABLE proxy_tariff_v2;
DROP TABLE tou_period_v2;
DROP TABLE tou_plan_v2;
DROP TRIGGER tou_plan_publish_guard_trigger ON catalog_release;
CREATE TRIGGER tou_plan_publish_guard_trigger AFTER UPDATE OF status ON catalog_release FOR EACH ROW EXECUTE FUNCTION tou_plan_publish_guard();
DROP TRIGGER proxy_tariff_publish_guard_trigger ON catalog_release;
CREATE TRIGGER proxy_tariff_publish_guard_trigger AFTER UPDATE OF status ON catalog_release FOR EACH ROW EXECUTE FUNCTION proxy_tariff_publish_guard();
ALTER TABLE catalog_release DROP CONSTRAINT catalog_release_schema_version_check;
ALTER TABLE catalog_release ADD CONSTRAINT catalog_release_schema_version_check CHECK (schema_version = '1.0.0');
DELETE FROM schema_migration WHERE version='000007_catalog_review_publication';
COMMIT;
