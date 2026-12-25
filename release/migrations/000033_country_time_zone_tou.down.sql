BEGIN;
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM public.catalog_country_time_zone
    WHERE NOT (
      (country_code = 'CN' AND default_time_zone = 'Asia/Shanghai')
      OR (country_code = 'VN' AND default_time_zone = 'Asia/Ho_Chi_Minh')
    )
  ) THEN
    RAISE EXCEPTION USING MESSAGE='COUNTRY_TIME_ZONE_ROLLBACK_REQUIRES_SEED_ONLY';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tou_plan_v3 tou
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_price_area_country area
      ON area.price_area_object_id=tou.price_area_object_id
    WHERE area.country_code <> 'CN' AND release.status IN ('PUBLISHED','INACTIVE')
  ) THEN
    RAISE EXCEPTION USING MESSAGE='COUNTRY_TIME_ZONE_ROLLBACK_REQUIRES_EMPTY_FOREIGN_TOU';
  END IF;
END $$;
DROP TRIGGER catalog_tou_source_country_guard_trigger ON public.tou_price_area_source;
DROP FUNCTION public.catalog_tou_source_country_guard();
DROP TRIGGER catalog_tou_family_publish_lock_trigger ON public.catalog_release;
DROP FUNCTION public.catalog_tou_family_publish_lock_country();
CREATE TRIGGER catalog_tou_family_publish_lock_trigger
  BEFORE UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_tou_family_publish_lock();
DROP TRIGGER catalog_country_scope_publish_trigger ON public.catalog_release;
DROP FUNCTION public.catalog_country_scope_publish_guard_multi_country();
CREATE TRIGGER catalog_country_scope_publish_trigger
  AFTER UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_country_scope_publish_guard();
DROP TABLE public.catalog_country_time_zone;
DELETE FROM public.schema_migration WHERE version='000033_country_time_zone_tou';
COMMIT;
