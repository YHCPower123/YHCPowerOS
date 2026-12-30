BEGIN;

-- The existing negative effective boundary is the single formal source for
-- GEO deletion and stoppage. Older rows retain their DELETED meaning.
ALTER TABLE public.catalog_current_absence
  ADD COLUMN reason text NOT NULL DEFAULT 'DELETED'
  CONSTRAINT catalog_current_absence_reason_ck CHECK (reason IN ('DELETED','STOPPED'));

CREATE FUNCTION public.catalog_geo_monthly_stop_preview(
  selected_release_id uuid, effective_month text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE selected record; selected_business_key jsonb; stop_from timestamptz;
  related_releases jsonb; boundaries jsonb; blocked boolean;
BEGIN
  IF effective_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_INVALID_MONTH';
  END IF;
  -- Business months are canonical UTC labels. No CN/VN offset is inferred.
  stop_from := ((effective_month || '-01 00:00:00')::timestamp AT TIME ZONE 'UTC');
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
    CASE object.category_code
      WHEN 'ADMIN_REGION' THEN jsonb_build_object('regionCode',region.region_code)
      WHEN 'PRICE_AREA' THEN jsonb_build_object('priceAreaCode',area.price_area_code)
      WHEN 'REGION_PRICE_AREA_BINDING' THEN jsonb_build_object(
        'regionObjectId',binding.region_object_id,
        'coverageType',binding.coverage_type)
    END AS selected_key
    INTO selected
    FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    LEFT JOIN public.admin_region region ON region.release_id=release.release_id
    LEFT JOIN public.price_area area ON area.release_id=release.release_id
    LEFT JOIN public.region_price_area_binding_v2 binding
      ON binding.release_id=release.release_id
    WHERE release.release_id=selected_release_id;
  IF NOT FOUND OR selected.category_code NOT IN
      ('ADMIN_REGION','PRICE_AREA','REGION_PRICE_AREA_BINDING')
      OR selected.status<>'PUBLISHED' OR selected.selected_key IS NULL THEN
    RETURN NULL;
  END IF;
  selected_business_key:=selected.selected_key;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'releaseId',release.release_id,'version',release.version,
      'status',release.status,'validFrom',release.valid_from,
      'validTo',release.valid_to,'publishedAt',release.published_at)
      ORDER BY release.version,release.release_id),'[]'::jsonb)
    INTO related_releases FROM public.catalog_release release
    WHERE release.object_id=selected.object_id
      AND release.status IN ('PUBLISHED','INACTIVE');
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'absenceId',gap.absence_id,'reason',gap.reason,
      'validFrom',gap.valid_from,'validTo',gap.valid_to,
      'operationAt',gap.deleted_at)
      ORDER BY gap.valid_from,gap.absence_id),'[]'::jsonb)
    INTO boundaries FROM public.catalog_current_absence gap
    WHERE gap.category_code=selected.category_code
      AND gap.scope_type=selected.scope_type
      AND gap.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
      AND gap.business_key=selected_business_key;
  blocked:=
    (selected.category_code<>'ADMIN_REGION' AND selected.valid_from>stop_from)
    OR (selected.valid_to IS NOT NULL AND selected.valid_to<=stop_from)
    OR EXISTS (
      SELECT 1 FROM public.catalog_release later
      WHERE later.object_id=selected.object_id AND later.status='PUBLISHED'
        AND later.release_id<>selected_release_id
        AND (selected.category_code='ADMIN_REGION' OR later.valid_from<=stop_from)
        AND (later.valid_from>selected.valid_from OR
          (later.valid_from=selected.valid_from AND later.version>selected.version)))
    OR EXISTS (
      SELECT 1 FROM public.catalog_current_absence gap
      WHERE gap.category_code=selected.category_code
        AND gap.scope_type=selected.scope_type
        AND gap.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
        AND gap.business_key=selected_business_key
        AND gap.valid_from<=stop_from
        AND (gap.valid_to IS NULL OR stop_from<gap.valid_to)
        AND NOT (selected.published_at>gap.deleted_at
          AND selected.valid_from>=gap.valid_from));
  RETURN jsonb_build_object(
    'targetReleaseId',selected_release_id,'categoryCode',selected.category_code,
    'businessKey',selected_business_key,'effectiveMonth',effective_month,
    'blocked',blocked,'fingerprint',md5(jsonb_build_array(
      to_jsonb(selected),related_releases,boundaries,stop_from,blocked)::text));
END;
$$;
ALTER FUNCTION public.catalog_geo_monthly_stop_preview(uuid,text)
  OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_geo_monthly_stop_preview(uuid,text)
  FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_geo_monthly_stop_preview(uuid,text)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_stop_geo_monthly(
  selected_release_id uuid, effective_month text,
  expected_fingerprint text, actor_id uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE selected record; preview jsonb; stop_from timestamptz;
  new_absence_id uuid;
BEGIN
  SELECT release.object_id,object.category_code INTO selected
    FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    WHERE release.release_id=selected_release_id
      AND release.status='PUBLISHED';
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_TARGET_NOT_PUBLISHED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array('GEO_STOP',selected.category_code,selected.object_id)::text,0));
  PERFORM release_id FROM public.catalog_release
    WHERE release_id=selected_release_id AND status='PUBLISHED' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_SELECTION_CHANGED';
  END IF;
  preview:=public.catalog_geo_monthly_stop_preview(selected_release_id,effective_month);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_SELECTION_CHANGED';
  END IF;
  IF (preview->>'blocked')::boolean THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_STOP_TARGET_NOT_CURRENT';
  END IF;
  stop_from:=((effective_month || '-01 00:00:00')::timestamp AT TIME ZONE 'UTC');
  new_absence_id:=gen_random_uuid();
  INSERT INTO public.catalog_current_absence
    (absence_id,category_code,scope_type,owner_oem_id,business_key,
     valid_from,valid_to,deleted_release_id,deleted_by,reason)
  SELECT new_absence_id,object.category_code,object.scope_type,object.owner_oem_id,
    preview->'businessKey',stop_from,NULL,selected_release_id,actor_id,'STOPPED'
    FROM public.catalog_object object WHERE object.object_id=selected.object_id;
  PERFORM public.bump_catalog_ui_generation(ARRAY['geo-grid']);
  RETURN jsonb_build_object('status','STOPPED','stopId',new_absence_id,
    'targetReleaseId',selected_release_id,'effectiveMonth',effective_month);
END;
$$;
ALTER FUNCTION public.catalog_stop_geo_monthly(uuid,text,text,uuid)
  OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_stop_geo_monthly(uuid,text,text,uuid)
  FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_stop_geo_monthly(uuid,text,text,uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

INSERT INTO public.schema_migration(version) VALUES ('000037_catalog_geo_monthly_stop');
COMMIT;
