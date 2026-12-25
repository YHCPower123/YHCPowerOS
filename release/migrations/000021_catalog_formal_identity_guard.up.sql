BEGIN;

-- Protect stable GEO identities across objects and the ordinary TOU base
-- across source files, applicability labels and times within one local month.
CREATE FUNCTION public.catalog_formal_identity_publish_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  category text;
  release_scope text;
  release_owner uuid;
  region_code_value text;
  area_code_value text;
  source_area uuid;
  effective_month timestamp;
  business_key text;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id
    INTO category,release_scope,release_owner FROM public.catalog_object
    WHERE object_id=NEW.object_id;
  -- Only the identities protected below need a fresh post-lock snapshot.
  -- Other catalog categories keep their existing publication behavior.
  IF (category IN ('ADMIN_REGION','PRICE_AREA')
      OR (category='TOU_PLAN' AND NEW.schema_version='3.0.0'))
      AND current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_PUBLICATION_REQUIRES_READ_COMMITTED';
  END IF;

  IF category='ADMIN_REGION' THEN
    SELECT region_code INTO region_code_value FROM public.admin_region WHERE release_id=NEW.release_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    business_key := jsonb_build_array(category,release_scope,release_owner,region_code_value)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM public.admin_region prior_region
      JOIN public.catalog_release prior ON prior.release_id=prior_region.release_id
      JOIN public.catalog_object prior_object ON prior_object.object_id=prior.object_id
      WHERE prior.status='PUBLISHED' AND prior.release_id<>NEW.release_id
        AND (prior.object_id<>NEW.object_id OR prior.valid_from=NEW.valid_from)
        AND prior_object.category_code=category AND prior_object.scope_type=release_scope
        AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
        AND prior_region.region_code=region_code_value
    ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;

  ELSIF category='PRICE_AREA' THEN
    SELECT price_area_code INTO area_code_value FROM public.price_area WHERE release_id=NEW.release_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    business_key := jsonb_build_array(category,release_scope,release_owner,area_code_value)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM public.price_area prior_area
      JOIN public.catalog_release prior ON prior.release_id=prior_area.release_id
      JOIN public.catalog_object prior_object ON prior_object.object_id=prior.object_id
      WHERE prior.status='PUBLISHED' AND prior.object_id<>NEW.object_id
        AND prior_object.category_code=category AND prior_object.scope_type=release_scope
        AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
        AND prior_area.price_area_code=area_code_value
    ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;

  ELSIF category='TOU_PLAN' AND NEW.schema_version='3.0.0' THEN
    SELECT price_area_object_id INTO source_area FROM public.tou_plan_v3 WHERE release_id=NEW.release_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    effective_month := date_trunc('month',NEW.valid_from AT TIME ZONE 'Asia/Shanghai');
    business_key := jsonb_build_array(category,release_scope,release_owner,source_area,effective_month)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM public.tou_plan_v3 prior_tou
      JOIN public.catalog_release prior ON prior.release_id=prior_tou.release_id
      JOIN public.catalog_object prior_object ON prior_object.object_id=prior.object_id
      WHERE prior.release_id<>NEW.release_id AND prior.status='PUBLISHED'
        AND prior.schema_version='3.0.0'
        AND prior_object.category_code=category AND prior_object.scope_type=release_scope
        AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
        AND prior_tou.price_area_object_id=source_area
        AND date_trunc('month',prior.valid_from AT TIME ZONE 'Asia/Shanghai')=effective_month
    ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER catalog_formal_identity_publish_guard_trigger
  AFTER UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_formal_identity_publish_guard();

INSERT INTO public.schema_migration(version) VALUES ('000021_catalog_formal_identity_guard');
COMMIT;
