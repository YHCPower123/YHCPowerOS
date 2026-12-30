BEGIN;
-- Restore the exact pre-45 functions; preserve owners/ACLs and all data.
CREATE OR REPLACE FUNCTION public.catalog_retail_tou_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; rates jsonb; sources jsonb; refs jsonb; snapshot jsonb; boundary jsonb;
BEGIN
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
    to_jsonb(price) AS price_data INTO target
  FROM public.catalog_release release
  JOIN public.catalog_object object USING(object_id)
  JOIN public.retail_tou_tariff price USING(release_id)
  WHERE release.release_id=target_release_id AND release.status IN ('PUBLISHED','INACTIVE')
    AND release.schema_version='1.0.0' AND object.category_code='RETAIL_TOU_TARIFF';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(rate) ORDER BY rate.tier_code),'[]'::jsonb)
    INTO rates FROM public.retail_tou_rate rate WHERE rate.release_id=target_release_id;
  SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb)
    INTO sources FROM public.catalog_release_source source WHERE source.release_id=target_release_id;
  SELECT to_jsonb(month) INTO boundary FROM public.catalog_release_business_month month
    WHERE month.release_id=target_release_id;
  refs:=jsonb_build_object(
    'reviewRelease',(SELECT count(*) FROM public.catalog_review_publication_release WHERE release_id=target_release_id),
    'reviewCandidate',(SELECT count(*) FROM public.catalog_review_publication_candidate WHERE release_id=target_release_id));
  snapshot:=jsonb_build_object('release',to_jsonb(target),'rates',rates,'sources',sources,
    'references',refs,'businessBoundary',boundary);
  RETURN jsonb_build_object('targetReleaseId',target_release_id,'targetObjectId',target.object_id,
    'countryCode',target.price_data->>'country_code','priceAreaObjectId',target.price_data->>'price_area_object_id',
    'billingPeriod',target.price_data->>'billing_period','usePurpose',target.price_data->>'use_purpose',
    'voltageBand',target.price_data->>'voltage_band','rateCount',jsonb_array_length(rates),
    'references',refs,'businessBoundary',boundary,'fingerprint',md5(snapshot::text));
END;
$$;

CREATE OR REPLACE FUNCTION public.catalog_delete_retail_tou_exact(
  target_release_id uuid,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; preview jsonb; deletion_id uuid;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REQUIRES_READ_COMMITTED';
  END IF;
  -- Same lock order as publication/stop: revision, then the selected rows.
  PERFORM revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE;
  SELECT release.object_id,release.status,price.price_area_object_id,price.billing_period,
    price.use_purpose,price.voltage_band INTO target
  FROM public.catalog_release release JOIN public.catalog_object object USING(object_id)
  JOIN public.retail_tou_tariff price USING(release_id)
  WHERE release.release_id=target_release_id AND release.status IN ('PUBLISHED','INACTIVE')
    AND release.schema_version='1.0.0' AND object.category_code='RETAIL_TOU_TARIFF';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(
    'RETAIL_TOU_TARIFF',target.price_area_object_id,target.billing_period,target.use_purpose,target.voltage_band)::text,0));
  PERFORM object_id FROM public.catalog_object WHERE object_id=target.object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=target_release_id FOR UPDATE;
  PERFORM release_id,tier_code FROM public.retail_tou_rate
    WHERE release_id=target_release_id ORDER BY tier_code FOR UPDATE;
  PERFORM release_id,source_id FROM public.catalog_release_source
    WHERE release_id=target_release_id ORDER BY source_id FOR UPDATE;
  preview:=public.catalog_retail_tou_delete_preview(target_release_id);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  INSERT INTO public.catalog_retail_tou_delete_ticket(transaction_id,release_id,object_id)
    VALUES(txid_current(),target_release_id,target.object_id);
  IF target.status='PUBLISHED' THEN
    UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=target_release_id;
  END IF;
  DELETE FROM public.catalog_review_publication_release WHERE release_id=target_release_id;
  DELETE FROM public.catalog_review_publication_candidate WHERE release_id=target_release_id;
  DELETE FROM public.retail_tou_rate WHERE release_id=target_release_id;
  DELETE FROM public.retail_tou_tariff WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release_source WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release WHERE release_id=target_release_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.catalog_object object WHERE object.object_id=target.object_id
    AND NOT EXISTS(SELECT 1 FROM public.catalog_release release WHERE release.object_id=object.object_id);
  DELETE FROM public.catalog_retail_tou_delete_ticket
    WHERE transaction_id=txid_current() AND release_id=target_release_id;
  deletion_id:=gen_random_uuid();
  INSERT INTO public.catalog_retail_tou_delete_audit
    (deletion_id,target_release_id,target_object_id,selection_fingerprint,deleted_by)
    VALUES(deletion_id,target_release_id,target.object_id,expected_fingerprint,actor_id);
  PERFORM * FROM public.bump_catalog_ui_generation(ARRAY['retail-tou-tariffs']::text[]);
  RETURN jsonb_build_object('status','DELETED','targetReleaseId',target_release_id,
    'targetObjectId',target.object_id,'deletionId',deletion_id);
END;
$$;

DELETE FROM public.schema_migration WHERE version='000045_residential_current_delete';
COMMIT;
