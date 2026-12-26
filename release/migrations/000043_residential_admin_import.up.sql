BEGIN;

-- Independent of paused auth migration 41. Existing import review tables keep
-- their meaning: APPLIED stages candidates; only the normal catalog publishes.
ALTER TABLE public.catalog_import_candidate DROP CONSTRAINT catalog_import_candidate_target_catalog_type_check;
ALTER TABLE public.catalog_import_candidate ADD CONSTRAINT catalog_import_candidate_target_catalog_type_check
  CHECK (target_catalog_type IN ('geo-grid','tou-plans','proxy-tariffs','retail-tou-tariffs'));

CREATE TABLE public.catalog_residential_import (
  batch_id uuid PRIMARY KEY REFERENCES public.catalog_import_batch(batch_id),
  country_code text NOT NULL CHECK (country_code IN ('CN','VN')),
  document jsonb NOT NULL CHECK (jsonb_typeof(document)='object'
    AND document->>'batchId'=batch_id::text AND document->>'countryCode'=country_code
    AND document->>'fileSha256' ~ '^[0-9a-f]{64}$'
    AND document->>'previewSha256' ~ '^[0-9a-f]{64}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.catalog_residential_import OWNER TO yhcpower_app;
REVOKE ALL ON public.catalog_residential_import FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,UPDATE(document,updated_at) ON public.catalog_residential_import TO yhcpower_runtime;
CREATE INDEX catalog_residential_import_country_idx ON public.catalog_residential_import(country_code,updated_at DESC);

CREATE FUNCTION public.catalog_stage_residential_import(request jsonb,state jsonb,actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item jsonb; bid uuid; existing jsonb; country text;
BEGIN
  country=state->>'countryCode';bid=(state->>'batchId')::uuid;
  IF (actor IS NOT NULL AND country IN ('CN','VN') AND jsonb_typeof(request->'candidates')='array'
      AND jsonb_array_length(request->'candidates') BETWEEN 1 AND 10000
      AND request->>'batchId'=bid::text
      AND request->>'sourceManifestSha256'=state->>'fileSha256'
      AND request->'summary'->>'countryCode'=country
      AND request->>'importerVersion'='resident-excel-v1:'||country||':'||(state->>'previewSha256')
      AND state->>'status'='PREVIEW' AND state->>'fileSha256' ~ '^[0-9a-f]{64}$'
      AND state->>'previewSha256' ~ '^[0-9a-f]{64}$') IS NOT TRUE THEN
    RAISE EXCEPTION 'RESIDENTIAL_IMPORT_INVALID';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(request->'candidates') LOOP
    IF (item->>'targetCatalogType'='retail-tou-tariffs' AND item->>'targetCategoryCode'='RETAIL_TOU_TARIFF'
        AND item->>'classification'='PENDING_REVIEW'
        AND item->>'sourceSha256'=state->>'fileSha256'
        AND item->>'sourceAssetId'='EXCEL:'||(state->>'fileSha256')) IS NOT TRUE THEN
      RAISE EXCEPTION 'RESIDENTIAL_IMPORT_CATEGORY_REQUIRED';
    END IF;
  END LOOP;
  PERFORM pg_advisory_xact_lock(hashtextextended('resident-import-stage:'||bid::text,0));
  SELECT document INTO existing FROM public.catalog_residential_import WHERE batch_id=bid;
  IF FOUND THEN
    IF existing->>'previewSha256' IS DISTINCT FROM state->>'previewSha256'
      OR existing->>'countryCode' IS DISTINCT FROM country THEN RAISE EXCEPTION 'RESIDENTIAL_IMPORT_IDENTITY_CONFLICT';END IF;
    RETURN;
  END IF;
  INSERT INTO public.catalog_import_batch(batch_id,source_manifest_sha256,importer_version,request_digest,status,summary_json,created_at,created_by,applied_at,applied_by)
    VALUES(bid,request->>'sourceManifestSha256',request->>'importerVersion',encode(sha256(convert_to(request::text,'UTF8')),'hex'),
      'APPLIED',request->'summary',now(),actor,now(),actor);
  FOR item IN SELECT value FROM jsonb_array_elements(request->'candidates') LOOP
    INSERT INTO public.catalog_import_candidate(candidate_id,batch_id,target_catalog_type,target_category_code,source_asset_id,source_locator,
      source_version,source_sha256,source_record_key,province_code,grid_area_code,classification,raw_payload,mapped_payload,conflict_group,blocker_codes,issues_json,created_at,created_by)
    VALUES((item->>'candidateId')::uuid,bid,'retail-tou-tariffs','RETAIL_TOU_TARIFF',item->>'sourceAssetId',item->>'sourceLocator',item->>'sourceVersion',
      item->>'sourceSha256',item->>'sourceRecordKey',item->>'provinceCode',item->>'gridAreaCode','PENDING_REVIEW',item->'rawPayload',
      NULLIF(item->'mappedPayload','null'::jsonb),item->>'conflictGroup',item->'blockerCodes',item->'issues',now(),actor);
  END LOOP;
  INSERT INTO public.catalog_import_event(event_id,batch_id,sequence,event_type,after_json,actor_id,occurred_at)
    VALUES(gen_random_uuid(),bid,1,'BATCH_APPLIED',jsonb_build_object('insertedCount',jsonb_array_length(request->'candidates')),actor,now());
  INSERT INTO public.catalog_residential_import(batch_id,country_code,document) VALUES(bid,country,state);
END;
$$;
ALTER FUNCTION public.catalog_stage_residential_import(jsonb,jsonb,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_stage_residential_import(jsonb,jsonb,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_stage_residential_import(jsonb,jsonb,uuid) TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES('000043_residential_admin_import');
COMMIT;
