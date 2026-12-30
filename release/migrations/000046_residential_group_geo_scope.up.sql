BEGIN;
CREATE TABLE public.residential_tariff_geo_scope (
 object_id uuid PRIMARY KEY REFERENCES public.catalog_object(object_id) ON DELETE CASCADE,
 country_code text NOT NULL CHECK(country_code ~ '^[A-Z]{2}$'),
 region_object_ids uuid[] NOT NULL CHECK(cardinality(region_object_ids)>0),
 excluded_region_object_ids uuid[] NOT NULL DEFAULT '{}',
 qualification text NOT NULL DEFAULT '',
 source_group_id text NOT NULL,
 source_record_ids text[] NOT NULL CHECK(cardinality(source_record_ids)>0)
);
ALTER TABLE public.residential_tariff_geo_scope OWNER TO yhcpower_app;
REVOKE ALL ON public.residential_tariff_geo_scope FROM PUBLIC;
GRANT SELECT ON public.residential_tariff_geo_scope TO yhcpower_runtime;
CREATE FUNCTION public.validate_residential_geo_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE region_id uuid;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.catalog_object o JOIN public.catalog_release r USING(object_id)
   JOIN public.residential_tariff t USING(release_id)
   WHERE o.object_id=NEW.object_id AND o.category_code='RETAIL_TOU_TARIFF'
     AND o.scope_type='GLOBAL' AND o.owner_oem_id IS NULL AND r.status='PUBLISHED'
     AND t.country_code=NEW.country_code) THEN
   RAISE EXCEPTION 'RESIDENTIAL_SCOPE_OBJECT_INVALID';
 END IF;
 IF array_position(NEW.region_object_ids,NULL) IS NOT NULL
    OR array_position(NEW.excluded_region_object_ids,NULL) IS NOT NULL
    OR cardinality(NEW.region_object_ids)<>(SELECT count(DISTINCT id) FROM unnest(NEW.region_object_ids) id)
    OR cardinality(NEW.excluded_region_object_ids)<>(SELECT count(DISTINCT id) FROM unnest(NEW.excluded_region_object_ids) id)
    OR NEW.source_group_id='' OR cardinality(NEW.source_record_ids)=0 THEN
   RAISE EXCEPTION 'RESIDENTIAL_SCOPE_IDENTITY_INVALID';
 END IF;
 FOREACH region_id IN ARRAY NEW.region_object_ids||NEW.excluded_region_object_ids LOOP
   IF NOT EXISTS (SELECT 1 FROM public.catalog_object o WHERE o.object_id=region_id AND o.category_code='ADMIN_REGION' AND o.scope_type='GLOBAL' AND o.owner_oem_id IS NULL)
      OR public.catalog_country_code_for_region(region_id) IS DISTINCT FROM NEW.country_code THEN
     RAISE EXCEPTION 'RESIDENTIAL_SCOPE_REGION_INVALID';
   END IF;
 END LOOP;
 RETURN NEW;
END;
$$;
ALTER FUNCTION public.validate_residential_geo_scope() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.validate_residential_geo_scope() FROM PUBLIC,yhcpower_runtime;
CREATE TRIGGER residential_geo_scope_validate BEFORE INSERT OR UPDATE
 ON public.residential_tariff_geo_scope FOR EACH ROW EXECUTE FUNCTION public.validate_residential_geo_scope();
CREATE TRIGGER residential_geo_scope_revision AFTER INSERT OR UPDATE OR DELETE
 ON public.residential_tariff_geo_scope FOR EACH ROW EXECUTE FUNCTION public.bump_catalog_formal_data_revision();
INSERT INTO public.schema_migration(version) VALUES('000046_residential_group_geo_scope');
COMMIT;
