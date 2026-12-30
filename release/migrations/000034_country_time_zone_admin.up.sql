BEGIN;

-- COUNTRY v2 drafts carry the proposed IANA zone. Published reads continue
-- through catalog_country_time_zone, which has one row per formal country.
ALTER TABLE public.admin_region ADD COLUMN time_zone text;
ALTER TABLE public.admin_region ADD CONSTRAINT admin_region_time_zone_country_ck
  CHECK (time_zone IS NULL OR region_level = 'COUNTRY');

CREATE FUNCTION public.catalog_country_time_zone_publish_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  category text;
  object_scope text;
  object_owner uuid;
  v_country_code text;
  v_region_level text;
  proposed_zone text;
  current_zone text;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id INTO category,object_scope,object_owner
    FROM public.catalog_object WHERE object_id = NEW.object_id;
  IF category <> 'ADMIN_REGION' THEN RETURN NEW; END IF;
  SELECT region_code, admin_region.region_level, time_zone
    INTO v_country_code, v_region_level, proposed_zone
  FROM public.admin_region WHERE release_id = NEW.release_id;
  IF v_region_level <> 'COUNTRY' THEN RETURN NEW; END IF;

  IF NEW.schema_version = '2.0.0' THEN
    IF object_scope <> 'GLOBAL' OR object_owner IS NOT NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'COUNTRY_SCOPE_INVALID';
    END IF;
    IF v_country_code !~ '^[A-Z]{2}$' OR proposed_zone IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = proposed_zone) THEN
      RAISE EXCEPTION USING MESSAGE = 'COUNTRY_TIME_ZONE_INVALID';
    END IF;
    SELECT default_time_zone INTO current_zone
      FROM public.catalog_country_time_zone WHERE catalog_country_time_zone.country_code = v_country_code
      FOR UPDATE;
    IF current_zone IS NOT NULL AND current_zone <> proposed_zone AND (
      EXISTS (
        SELECT 1 FROM public.tou_plan_v3 plan
        JOIN public.catalog_release release USING (release_id)
        JOIN public.catalog_price_area_country area
          ON area.price_area_object_id = plan.price_area_object_id
        WHERE area.country_code = v_country_code
          AND release.status IN ('PUBLISHED', 'INACTIVE')
      ) OR EXISTS (
        SELECT 1 FROM public.tou_plan_v4 plan
        JOIN public.catalog_release release USING (release_id)
        JOIN public.catalog_price_area_country area
          ON area.price_area_object_id = plan.price_area_object_id
        WHERE area.country_code = v_country_code
          AND release.status IN ('PUBLISHED', 'INACTIVE')
      ) OR (v_country_code = 'CN' AND EXISTS (
        SELECT 1 FROM public.catalog_release release
        JOIN public.catalog_object object ON object.object_id = release.object_id
        WHERE object.category_code = 'TOU_PLAN'
          AND release.schema_version IN ('1.0.0', '2.0.0')
          AND release.status IN ('PUBLISHED', 'INACTIVE')
      )) OR (v_country_code = 'VN' AND EXISTS (
        SELECT 1 FROM public.catalog_release release
        JOIN public.catalog_object object ON object.object_id = release.object_id
        WHERE object.category_code = 'RETAIL_TOU_TARIFF'
          AND release.status IN ('PUBLISHED', 'INACTIVE')
      ))
    ) THEN
      RAISE EXCEPTION USING MESSAGE = 'COUNTRY_TIME_ZONE_IN_USE';
    END IF;
    INSERT INTO public.catalog_country_time_zone(country_code, default_time_zone)
    VALUES (v_country_code, proposed_zone)
    ON CONFLICT (country_code) DO UPDATE
      SET default_time_zone = EXCLUDED.default_time_zone;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.catalog_country_time_zone
    WHERE catalog_country_time_zone.country_code = v_country_code
  ) THEN
    RAISE EXCEPTION USING MESSAGE = 'COUNTRY_TIME_ZONE_REQUIRED';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_country_time_zone_publish_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_country_time_zone_publish_guard() FROM PUBLIC;
CREATE TRIGGER catalog_country_time_zone_publish_trigger
  AFTER UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_country_time_zone_publish_guard();

INSERT INTO public.schema_migration(version) VALUES ('000034_country_time_zone_admin');
COMMIT;
