BEGIN;

-- Existing conflicts are not selected or rewritten here. Every new publication
-- locks its exact formal business key and refuses a second current value.
CREATE FUNCTION catalog_current_formal_publish_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  category text;
  release_scope text;
  release_owner uuid;
  business_key text;
  tou tou_plan_v3%ROWTYPE;
  tou_is_base boolean;
  tariff proxy_tariff_v3%ROWTYPE;
  binding region_price_area_binding_v2%ROWTYPE;
BEGIN
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code,scope_type,owner_oem_id
    INTO category,release_scope,release_owner FROM catalog_object WHERE object_id=NEW.object_id;

  IF category='PRICE_AREA' THEN
    business_key := jsonb_build_array(category,release_scope,release_owner,
      NEW.object_id,NEW.valid_from)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM catalog_release prior
      WHERE prior.object_id=NEW.object_id AND prior.release_id<>NEW.release_id
        AND prior.status='PUBLISHED' AND prior.valid_from=NEW.valid_from
    ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;

  ELSIF category='TOU_PLAN' AND NEW.schema_version='3.0.0' THEN
    SELECT * INTO tou FROM tou_plan_v3 WHERE release_id=NEW.release_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    SELECT EXISTS(SELECT 1 FROM catalog_release_source
                  WHERE release_id=NEW.release_id AND source_type_code='APPROVED_BASE_TABLE') INTO tou_is_base;
    business_key := jsonb_build_array(category,release_scope,release_owner,
      tou.price_area_object_id,NEW.valid_from)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM catalog_release prior
      JOIN catalog_object prior_object ON prior_object.object_id=prior.object_id
      JOIN tou_plan_v3 prior_tou ON prior_tou.release_id=prior.release_id
      WHERE prior.release_id<>NEW.release_id AND prior.status='PUBLISHED'
        AND prior.schema_version='3.0.0' AND prior.valid_from=NEW.valid_from
        AND prior_object.category_code=category AND prior_object.scope_type=release_scope
        AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
        AND prior_tou.price_area_object_id=tou.price_area_object_id
        AND (tou_is_base
          OR EXISTS(SELECT 1 FROM catalog_release_source prior_source
                    WHERE prior_source.release_id=prior.release_id AND prior_source.source_type_code='APPROVED_BASE_TABLE')
          OR (
            ARRAY(SELECT unnest(prior_tou.applicable_cities) ORDER BY 1)=ARRAY(SELECT unnest(tou.applicable_cities) ORDER BY 1)
            AND ARRAY(SELECT unnest(prior_tou.applicable_user_categories) ORDER BY 1)=ARRAY(SELECT unnest(tou.applicable_user_categories) ORDER BY 1)
            AND ARRAY(SELECT unnest(prior_tou.applicable_user_types) ORDER BY 1)=ARRAY(SELECT unnest(tou.applicable_user_types) ORDER BY 1)
          ))
    ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;

  ELSIF category='PROXY_TARIFF' AND NEW.schema_version='3.0.0' THEN
    SELECT * INTO tariff FROM proxy_tariff_v3 WHERE release_id=NEW.release_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    -- City, source grid and capacity are not binding dimensions once the
    -- actual price area is known. A null field remains distinct from zero.
    business_key := jsonb_build_array(category,release_scope,release_owner,
      tariff.price_area_object_id,tariff.billing_period,tariff.user_category,
      tariff.user_type,tariff.billing_mode,tariff.voltage_level,tariff.tax_included)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM catalog_release prior
      JOIN catalog_object prior_object ON prior_object.object_id=prior.object_id
      JOIN proxy_tariff_v3 prior_tariff ON prior_tariff.release_id=prior.release_id
      WHERE prior.release_id<>NEW.release_id AND prior.status='PUBLISHED'
        AND prior.schema_version='3.0.0'
        AND prior_object.category_code=category AND prior_object.scope_type=release_scope
        AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
        AND prior_tariff.price_area_object_id=tariff.price_area_object_id
        AND prior_tariff.billing_period IS NOT DISTINCT FROM tariff.billing_period
        AND prior_tariff.user_category IS NOT DISTINCT FROM tariff.user_category
        AND prior_tariff.user_type IS NOT DISTINCT FROM tariff.user_type
        AND prior_tariff.billing_mode IS NOT DISTINCT FROM tariff.billing_mode
        AND prior_tariff.voltage_level IS NOT DISTINCT FROM tariff.voltage_level
        AND prior_tariff.tax_included=tariff.tax_included
    ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;

  ELSIF category='REGION_PRICE_AREA_BINDING' AND NEW.schema_version='2.0.0' THEN
    SELECT * INTO binding FROM region_price_area_binding_v2 WHERE release_id=NEW.release_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    business_key := jsonb_build_array(category,release_scope,release_owner,
      binding.region_object_id,binding.coverage_type,NEW.valid_from)::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(business_key,0));
    IF EXISTS (
      SELECT 1 FROM catalog_release prior
      JOIN catalog_object prior_object ON prior_object.object_id=prior.object_id
      JOIN region_price_area_binding_v2 prior_binding ON prior_binding.release_id=prior.release_id
      WHERE prior.release_id<>NEW.release_id AND prior.status='PUBLISHED'
        AND prior.schema_version='2.0.0' AND prior.valid_from=NEW.valid_from
        AND prior_object.category_code=category AND prior_object.scope_type=release_scope
        AND prior_object.owner_oem_id IS NOT DISTINCT FROM release_owner
        AND prior_binding.region_object_id=binding.region_object_id
        AND prior_binding.coverage_type=binding.coverage_type
    ) THEN RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT', ERRCODE='23505'; END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER catalog_current_formal_publish_guard_trigger
  AFTER UPDATE OF status ON catalog_release
  FOR EACH ROW EXECUTE FUNCTION catalog_current_formal_publish_guard();

INSERT INTO schema_migration(version) VALUES ('000017_current_formal_publication_guard');
COMMIT;
