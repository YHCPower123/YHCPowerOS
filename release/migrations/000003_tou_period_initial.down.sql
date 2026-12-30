BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM tou_plan) OR EXISTS (SELECT 1 FROM tou_period) THEN
    RAISE EXCEPTION USING MESSAGE='TOU_PERIOD_ROLLBACK_REQUIRES_EMPTY_TABLES';
  END IF;
END $$;
DROP TRIGGER IF EXISTS tou_plan_publish_guard_trigger ON catalog_release;
DROP TRIGGER IF EXISTS tou_period_overlap_trigger ON tou_period;
DROP TRIGGER IF EXISTS tou_period_payload_guard_trigger ON tou_period;
DROP TRIGGER IF EXISTS tou_plan_payload_guard_trigger ON tou_plan;
DROP TRIGGER IF EXISTS tou_plan_category_trigger ON tou_plan;
DROP FUNCTION IF EXISTS tou_plan_publish_guard();
DROP FUNCTION IF EXISTS tou_period_assert_no_overlap();
DROP FUNCTION IF EXISTS tou_plan_assert_category();
DROP FUNCTION IF EXISTS tou_period_payload_guard();
DROP TABLE IF EXISTS tou_period;
DROP TABLE IF EXISTS tou_plan;
DELETE FROM schema_migration WHERE version='000003_tou_period_initial';
COMMIT;
