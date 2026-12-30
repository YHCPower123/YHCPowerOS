BEGIN;

-- One immutable country identity per actual price area.  This is derived
-- catalog identity, not a second price source or a historical candidate.
CREATE TABLE public.catalog_price_area_country (
  price_area_object_id uuid PRIMARY KEY REFERENCES public.catalog_object(object_id) ON DELETE CASCADE,
  country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$')
);
ALTER TABLE public.catalog_price_area_country OWNER TO yhcpower_app;
REVOKE ALL ON public.catalog_price_area_country FROM PUBLIC, yhcpower_runtime;
GRANT SELECT ON public.catalog_price_area_country TO yhcpower_runtime;

CREATE FUNCTION public.catalog_country_code_for_region_release(region_release uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = public AS $$
  WITH RECURSIVE chain AS (
    SELECT ar.release_id, ar.parent_region_release_id, ar.region_level,
           ar.region_code, 0 AS depth
    FROM public.admin_region ar WHERE ar.release_id = region_release
    UNION ALL
    SELECT parent.release_id, parent.parent_region_release_id,
           parent.region_level, parent.region_code, child.depth + 1
    FROM chain child JOIN public.admin_region parent
      ON parent.release_id = child.parent_region_release_id
    WHERE child.depth < 8
  )
  SELECT region_code FROM chain WHERE region_level = 'COUNTRY'
  ORDER BY depth DESC LIMIT 1
$$;

CREATE FUNCTION public.catalog_country_code_for_region(region_object uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN current_region.status = 'PUBLISHED'
    THEN public.catalog_country_code_for_region_release(current_region.release_id) END
  FROM (
    SELECT release_id, status FROM public.catalog_release
    WHERE object_id = region_object AND status IN ('PUBLISHED','INACTIVE')
    ORDER BY version DESC LIMIT 1
  ) current_region
$$;

-- All catalog data before this country slice was approved as Chinese data.
-- Reject any existing explicit contrary binding before assigning that identity.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.region_price_area_binding_v2 b
    JOIN public.catalog_release cr USING(release_id)
    WHERE cr.status = 'PUBLISHED'
      AND public.catalog_country_code_for_region(b.region_object_id) IS NOT NULL
      AND public.catalog_country_code_for_region(b.region_object_id) <> 'CN'
  ) THEN
    RAISE EXCEPTION USING MESSAGE = 'COUNTRY_SCOPE_EXISTING_BINDING_CONFLICT';
  END IF;
END;
$$;

INSERT INTO public.catalog_price_area_country(price_area_object_id, country_code)
SELECT object_id, 'CN' FROM public.catalog_object WHERE category_code = 'PRICE_AREA';

CREATE FUNCTION public.catalog_country_scope_publish_guard()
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
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN
    RETURN NEW;
  END IF;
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
        -- An old binding to a now-inactive region is unavailable, not a
        -- reason to block an unrelated administrative publication.
        AND public.catalog_country_code_for_region(b.region_object_id) IS NOT NULL
        AND public.catalog_country_code_for_region(b.region_object_id) <> area.country_code
    ) THEN
      RAISE EXCEPTION USING MESSAGE = 'COUNTRY_SCOPE_CONFLICT';
    END IF;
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
    SELECT country_code INTO area_country FROM public.catalog_price_area_country
    WHERE price_area_object_id = area_id;
    IF area_country IS DISTINCT FROM 'CN' THEN
      RAISE EXCEPTION USING MESSAGE = 'COUNTRY_SCOPE_CONFLICT';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_country_scope_publish_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_country_scope_publish_guard() FROM PUBLIC;

CREATE TRIGGER catalog_country_scope_publish_trigger
AFTER UPDATE OF status ON public.catalog_release
FOR EACH ROW EXECUTE FUNCTION public.catalog_country_scope_publish_guard();

INSERT INTO public.schema_migration(version) VALUES ('000032_country_catalog_scope');
COMMIT;
