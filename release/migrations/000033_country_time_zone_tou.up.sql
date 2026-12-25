BEGIN;

-- Country is the immutable identity from 000032. A time zone is an
-- attribute of that identity, not a second source of TOU or price values.
CREATE TABLE public.catalog_country_time_zone (
  country_code text PRIMARY KEY CHECK (country_code ~ '^[A-Z]{2}$'),
  default_time_zone text NOT NULL
);
ALTER TABLE public.catalog_country_time_zone OWNER TO yhcpower_app;
REVOKE ALL ON public.catalog_country_time_zone FROM PUBLIC, yhcpower_runtime;
GRANT SELECT ON public.catalog_country_time_zone TO yhcpower_runtime;
INSERT INTO public.catalog_country_time_zone(country_code,default_time_zone)
VALUES ('CN','Asia/Shanghai'),('VN','Asia/Ho_Chi_Minh');

DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM public.tou_price_area_source mapping
    LEFT JOIN public.catalog_price_area_country target
      ON target.price_area_object_id=mapping.target_price_area_object_id
    LEFT JOIN public.catalog_price_area_country source
      ON source.price_area_object_id=mapping.source_price_area_object_id
    WHERE target.country_code IS NULL OR source.country_code IS NULL
       OR target.country_code<>source.country_code
  ) THEN
    RAISE EXCEPTION USING MESSAGE='COUNTRY_SCOPE_EXISTING_TOU_MAPPING_CONFLICT';
  END IF;
END $$;

CREATE FUNCTION public.catalog_tou_source_country_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE target_country text; source_country text;
BEGIN
  SELECT country_code INTO target_country FROM public.catalog_price_area_country
  WHERE price_area_object_id=NEW.target_price_area_object_id;
  SELECT country_code INTO source_country FROM public.catalog_price_area_country
  WHERE price_area_object_id=NEW.source_price_area_object_id;
  IF target_country IS NULL OR source_country IS NULL
     OR target_country<>source_country THEN
    RAISE EXCEPTION USING MESSAGE='COUNTRY_SCOPE_CONFLICT';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_tou_source_country_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_source_country_guard() FROM PUBLIC;
CREATE TRIGGER catalog_tou_source_country_guard_trigger
  BEFORE INSERT OR UPDATE ON public.tou_price_area_source
  FOR EACH ROW EXECUTE FUNCTION public.catalog_tou_source_country_guard();

-- Keep the reviewed 000032 function intact for a lossless rollback. Only
-- the trigger target changes: any country with a registered time zone may
-- publish v3 TOU, never Chinese proxy tariffs or the Chinese-only v4 family.
CREATE FUNCTION public.catalog_country_scope_publish_guard_multi_country()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  category text;
  area_id uuid;
  region_id uuid;
  region_country text;
  area_country text;
  previous_country text;
  previous_level text;
  new_level text;
  area_time_zone text;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code INTO category FROM public.catalog_object WHERE object_id = NEW.object_id;

  IF category = 'ADMIN_REGION' THEN
    region_country := public.catalog_country_code_for_region_release(NEW.release_id);
    SELECT public.catalog_country_code_for_region_release(prior.release_id), ar.region_level
      INTO previous_country, previous_level
    FROM public.catalog_release prior JOIN public.admin_region ar USING(release_id)
    WHERE prior.object_id = NEW.object_id AND prior.release_id <> NEW.release_id
      AND prior.status IN ('PUBLISHED','INACTIVE')
    ORDER BY prior.version DESC LIMIT 1;
    SELECT region_level INTO new_level FROM public.admin_region WHERE release_id = NEW.release_id;
    IF region_country IS NULL OR region_country !~ '^[A-Z]{2}$'
       OR (previous_country IS NOT NULL AND previous_country <> region_country)
       OR (previous_level IS NOT NULL AND previous_level <> new_level) THEN
      RAISE EXCEPTION USING MESSAGE = 'COUNTRY_SCOPE_CONFLICT';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.region_price_area_binding_v2 b
      JOIN public.catalog_release binding_release ON binding_release.release_id = b.release_id
      JOIN public.catalog_price_area_country area ON area.price_area_object_id = b.price_area_object_id
      WHERE binding_release.status = 'PUBLISHED'
        AND public.catalog_country_code_for_region(b.region_object_id) IS NOT NULL
        AND public.catalog_country_code_for_region(b.region_object_id) <> area.country_code
    ) THEN RAISE EXCEPTION USING MESSAGE = 'COUNTRY_SCOPE_CONFLICT'; END IF;
  ELSIF category = 'REGION_PRICE_AREA_BINDING' AND NEW.schema_version = '2.0.0' THEN
    SELECT price_area_object_id, region_object_id INTO area_id, region_id
    FROM public.region_price_area_binding_v2 WHERE release_id = NEW.release_id;
    region_country := public.catalog_country_code_for_region(region_id);
    IF region_country IS NULL OR region_country !~ '^[A-Z]{2}$' THEN
      RAISE EXCEPTION USING MESSAGE = 'COUNTRY_SCOPE_UNRESOLVED';
    END IF;
    INSERT INTO public.catalog_price_area_country(price_area_object_id, country_code)
    VALUES (area_id, region_country) ON CONFLICT (price_area_object_id) DO NOTHING;
    SELECT country_code INTO area_country FROM public.catalog_price_area_country
    WHERE price_area_object_id = area_id;
    IF area_country IS DISTINCT FROM region_country THEN
      RAISE EXCEPTION USING MESSAGE = 'COUNTRY_SCOPE_CONFLICT';
    END IF;
  ELSIF category = 'PROXY_TARIFF' AND NEW.schema_version = '3.0.0' THEN
    SELECT price_area_object_id INTO area_id FROM public.proxy_tariff_v3
    WHERE release_id = NEW.release_id;
    SELECT country_code INTO area_country FROM public.catalog_price_area_country
    WHERE price_area_object_id = area_id;
    IF area_country IS DISTINCT FROM 'CN' THEN
      RAISE EXCEPTION USING MESSAGE = 'COUNTRY_SCOPE_CONFLICT';
    END IF;
  ELSIF category = 'TOU_PLAN' AND NEW.schema_version IN ('3.0.0', '4.0.0') THEN
    IF NEW.schema_version = '3.0.0' THEN
      SELECT price_area_object_id INTO area_id FROM public.tou_plan_v3
      WHERE release_id = NEW.release_id;
    ELSE
      SELECT price_area_object_id INTO area_id FROM public.tou_plan_v4
      WHERE release_id = NEW.release_id;
    END IF;
    SELECT area.country_code, country.default_time_zone
      INTO area_country,area_time_zone
    FROM public.catalog_price_area_country area
    LEFT JOIN public.catalog_country_time_zone country USING(country_code)
    WHERE area.price_area_object_id = area_id;
    IF area_country IS NULL OR area_time_zone IS NULL
       OR (NEW.schema_version = '4.0.0' AND area_country <> 'CN') THEN
      RAISE EXCEPTION USING MESSAGE = 'COUNTRY_SCOPE_CONFLICT';
    END IF;
    IF NEW.valid_from AT TIME ZONE area_time_zone <>
       date_trunc('month', NEW.valid_from AT TIME ZONE area_time_zone) THEN
      RAISE EXCEPTION USING MESSAGE = 'TOU_MONTH_START_REQUIRED';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_country_scope_publish_guard_multi_country() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_country_scope_publish_guard_multi_country() FROM PUBLIC;
DROP TRIGGER catalog_country_scope_publish_trigger ON public.catalog_release;
CREATE TRIGGER catalog_country_scope_publish_trigger
AFTER UPDATE OF status ON public.catalog_release
FOR EACH ROW EXECUTE FUNCTION public.catalog_country_scope_publish_guard_multi_country();

-- The pre-existing family lock enforced China midnight for every v3 plan.
-- Preserve its serialization and exact-delete rule; replace only the local
-- calendar alignment with the price area's formal time zone.
CREATE FUNCTION public.catalog_tou_family_publish_lock_country()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE category text; release_scope text; release_owner uuid; source_area uuid;
  area_time_zone text;
BEGIN
  IF NEW.schema_version <> '3.0.0' OR NOT (
    (OLD.status='DRAFT' AND NEW.status='PUBLISHED')
    OR (OLD.status='PUBLISHED' AND NEW.status='INACTIVE')
  ) THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id
    INTO category,release_scope,release_owner
  FROM public.catalog_object WHERE object_id=NEW.object_id;
  IF category <> 'TOU_PLAN' THEN RETURN NEW; END IF;
  IF OLD.status='PUBLISHED' AND NEW.status='INACTIVE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.catalog_tou_exact_delete_ticket ticket
                   WHERE ticket.transaction_id=txid_current()
                     AND ticket.release_id=OLD.release_id
                     AND ticket.object_id=OLD.object_id) THEN
      RAISE EXCEPTION USING MESSAGE='TOU_CURRENT_EXACT_DELETE_REQUIRED';
    END IF;
    RETURN NEW;
  END IF;
  SELECT price_area_object_id INTO source_area
  FROM public.tou_plan_v3 WHERE release_id=NEW.release_id;
  IF source_area IS NULL THEN RETURN NEW; END IF;
  SELECT country.default_time_zone
    INTO area_time_zone
  FROM public.catalog_price_area_country area
  LEFT JOIN public.catalog_country_time_zone country USING(country_code)
  WHERE area.price_area_object_id=source_area;
  IF area_time_zone IS NULL THEN
    RAISE EXCEPTION USING MESSAGE='COUNTRY_SCOPE_UNRESOLVED';
  END IF;
  IF NEW.valid_from AT TIME ZONE area_time_zone
     <> date_trunc('month',NEW.valid_from AT TIME ZONE area_time_zone) THEN
    RAISE EXCEPTION USING MESSAGE='TOU_MONTH_START_REQUIRED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array('TOU_PLAN_FAMILY',release_scope,release_owner,source_area)::text,0));
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_tou_family_publish_lock_country() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_family_publish_lock_country() FROM PUBLIC;
DROP TRIGGER catalog_tou_family_publish_lock_trigger ON public.catalog_release;
CREATE TRIGGER catalog_tou_family_publish_lock_trigger
  BEFORE UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_tou_family_publish_lock_country();

INSERT INTO public.schema_migration(version) VALUES ('000033_country_time_zone_tou');
COMMIT;
