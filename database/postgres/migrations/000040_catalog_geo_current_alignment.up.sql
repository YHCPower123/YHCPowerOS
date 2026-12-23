BEGIN;
-- Runtime already performs explicit-month draft/maintenance transactions.
-- Grant only the owned month attribute; no bootstrap/default privilege changes.
GRANT SELECT,INSERT,UPDATE,DELETE ON public.catalog_release_business_month TO yhcpower_runtime;
CREATE OR REPLACE FUNCTION public.catalog_release_business_month_required()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE category text; month_key text;
BEGIN
  IF OLD.status<>'DRAFT' OR NEW.status<>'PUBLISHED' THEN RETURN NEW; END IF;
  SELECT category_code INTO category FROM public.catalog_object WHERE object_id=NEW.object_id;
  IF NOT ((category='REGION_PRICE_AREA_BINDING' AND NEW.schema_version='2.0.0')
    OR (category='TOU_PLAN' AND NEW.schema_version IN ('3.0.0','4.0.0'))) THEN RETURN NEW; END IF;
  SELECT business_month INTO month_key FROM public.catalog_release_business_month WHERE release_id=NEW.release_id;
  IF month_key IS NULL THEN RAISE EXCEPTION USING MESSAGE='BUSINESS_MONTH_REQUIRED'; END IF;
  RETURN NEW;
END;
$$;
-- Reuse private, transaction-bound GEO tickets. A normal delete ticket cannot
-- authorize reference rewrites because its replacement is NULL.
ALTER TABLE public.catalog_geo_base_delete_ticket ADD COLUMN replacement_release_id uuid;

CREATE FUNCTION public.catalog_geo_reference_correction_allowed(table_name text, before_row jsonb, after_row jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE fields text[]; field_name text; changed boolean:=false;
BEGIN
  fields:=CASE table_name
    WHEN 'admin_region' THEN ARRAY['parent_region_release_id']
    WHEN 'region_default_path' THEN ARRAY['source_region_release_id','target_region_release_id']
    WHEN 'region_grid_binding' THEN ARRAY['region_release_id']
    WHEN 'region_price_area_binding' THEN ARRAY['region_release_id','price_area_release_id']
    WHEN 'region_resource_binding' THEN ARRAY['region_release_id'] ELSE NULL END;
  IF fields IS NULL OR (before_row-fields) IS DISTINCT FROM (after_row-fields) THEN RETURN false; END IF;
  FOREACH field_name IN ARRAY fields LOOP
    IF before_row->field_name IS DISTINCT FROM after_row->field_name THEN
      changed:=true;
      IF NOT EXISTS(SELECT 1 FROM public.catalog_geo_base_delete_ticket t
        JOIN public.catalog_release old_release ON old_release.release_id=t.release_id
        JOIN public.catalog_release replacement ON replacement.release_id=t.replacement_release_id
        WHERE t.transaction_id=txid_current()
          AND t.release_id::text=before_row->>field_name
          AND t.replacement_release_id::text=after_row->>field_name
          AND old_release.object_id=replacement.object_id
          AND t.object_id=old_release.object_id) THEN RETURN false; END IF;
    END IF;
  END LOOP;
  RETURN changed;
END;
$$;
ALTER FUNCTION public.catalog_geo_reference_correction_allowed(text,jsonb,jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_geo_reference_correction_allowed(text,jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_geo_reference_correction_allowed(text,jsonb,jsonb) TO yhcpower_runtime,yhcpower_catalog_delete_owner;

CREATE OR REPLACE FUNCTION public.geo_grid_payload_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_status text;
BEGIN
  IF TG_OP='UPDATE' AND public.catalog_geo_reference_correction_allowed(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' THEN
    SELECT status INTO parent_status FROM public.catalog_release WHERE release_id=OLD.release_id;
    IF parent_status IN ('PUBLISHED','INACTIVE') THEN
      RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN
    SELECT status INTO parent_status FROM public.catalog_release WHERE release_id=OLD.release_id;
    -- Draft editing owns its payload and requires no private delete-ticket
    -- inspection. Do not make runtime execute privileged ticket predicates.
    IF parent_status='DRAFT' THEN RETURN OLD; END IF;
    IF parent_status IN ('PUBLISHED','INACTIVE')
      AND NOT ((TG_TABLE_NAME='region_price_area_binding_v2'
                AND public.catalog_geo_binding_delete_ticketed(OLD.release_id))
               OR (TG_TABLE_NAME IN ('admin_region','price_area')
                AND public.catalog_geo_base_delete_ticketed(OLD.release_id))) THEN
      RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
    END IF;
    RETURN OLD;
  END IF;
  SELECT status INTO parent_status FROM public.catalog_release WHERE release_id=NEW.release_id;
  IF parent_status IS DISTINCT FROM 'DRAFT' THEN
    IF parent_status IN ('PUBLISHED','INACTIVE') THEN
      RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
    END IF;
    RAISE EXCEPTION USING MESSAGE='ILLEGAL_STATE_TRANSITION';
  END IF;
  RETURN NEW;
END;
$$;

-- Keep independent TOU/price references exact after a GEO correction. Only
-- known catalog tables change FK targets; GEO's own tree keeps live FKs.
CREATE FUNCTION public.catalog_geo_external_reference_live_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE identity uuid;
BEGIN
  identity:=(to_jsonb(NEW)->>TG_ARGV[0])::uuid;
  IF identity IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.catalog_release r
      JOIN public.catalog_object o USING(object_id)
      WHERE r.release_id=identity AND o.category_code=TG_ARGV[1]) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_REFERENCE_TARGET_MISSING';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_geo_external_reference_live_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_geo_external_reference_live_guard() FROM PUBLIC,yhcpower_runtime;
DO $$
DECLARE fk record; field_name text; category text;
BEGIN
  FOR fk IN SELECT c.*,t.relname AS table_name FROM pg_constraint c
    JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE c.contype='f' AND n.nspname='public'
      AND t.relname IN ('tou_plan','proxy_tariff','tou_plan_v2','proxy_tariff_v2','tou_plan_v3','tou_plan_v4','proxy_tariff_v3','retail_tou_tariff')
      AND c.confrelid IN ('public.admin_region'::regclass,'public.price_area'::regclass)
  LOOP
    IF cardinality(fk.conkey)<>1 THEN RAISE EXCEPTION 'UNEXPECTED_GEO_REFERENCE'; END IF;
    SELECT attname INTO field_name FROM pg_attribute WHERE attrelid=fk.conrelid AND attnum=fk.conkey[1];
    category:=CASE WHEN fk.confrelid='public.admin_region'::regclass THEN 'ADMIN_REGION' ELSE 'PRICE_AREA' END;
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I',fk.table_name,fk.conname);
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY(%I) REFERENCES public.catalog_reference_release(release_id)',fk.table_name,fk.conname,field_name);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF %I ON public.%I FOR EACH ROW EXECUTE FUNCTION public.catalog_geo_external_reference_live_guard(%L,%L)',fk.table_name||'_'||field_name||'_live',field_name,fk.table_name,field_name,category);
  END LOOP;
END;
$$;

-- Authorization identity only: retain the proven country of historical region
-- references without retaining or serving a deleted region business payload.
ALTER TABLE public.catalog_reference_release ADD COLUMN region_country_code text
  CHECK(region_country_code IS NULL OR region_country_code ~ '^[A-Z]{2}$');
UPDATE public.catalog_reference_release anchor SET region_country_code=public.catalog_country_code_for_region_release(anchor.release_id)
  WHERE EXISTS(SELECT 1 FROM public.admin_region region WHERE region.release_id=anchor.release_id);
CREATE FUNCTION public.catalog_region_reference_country_on_publish()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NEW.status='PUBLISHED' AND EXISTS(SELECT 1 FROM public.admin_region WHERE release_id=NEW.release_id) THEN
    UPDATE public.catalog_reference_release SET region_country_code=public.catalog_country_code_for_region_release(NEW.release_id)
      WHERE release_id=NEW.release_id;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_region_reference_country_on_publish() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_region_reference_country_on_publish() FROM PUBLIC,yhcpower_runtime;
CREATE TRIGGER catalog_region_reference_country_publish AFTER UPDATE OF status ON public.catalog_release
 FOR EACH ROW EXECUTE FUNCTION public.catalog_region_reference_country_on_publish();
CREATE FUNCTION public.catalog_country_for_historical_region_release(region_release uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(public.catalog_country_code_for_region_release(region_release),
   (SELECT region_country_code FROM public.catalog_reference_release WHERE release_id=region_release))
$$;
ALTER FUNCTION public.catalog_country_for_historical_region_release(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_country_for_historical_region_release(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_country_for_historical_region_release(uuid) TO yhcpower_runtime,yhcpower_catalog_delete_owner;

GRANT SELECT ON public.admin_region,public.region_default_path,public.region_grid_binding,
  public.region_price_area_binding,public.region_resource_binding TO yhcpower_catalog_delete_owner;
GRANT UPDATE(parent_region_release_id) ON public.admin_region TO yhcpower_catalog_delete_owner;
GRANT UPDATE(source_region_release_id,target_region_release_id) ON public.region_default_path TO yhcpower_catalog_delete_owner;
GRANT UPDATE(region_release_id) ON public.region_grid_binding,public.region_resource_binding TO yhcpower_catalog_delete_owner;
GRANT UPDATE(region_release_id,price_area_release_id) ON public.region_price_area_binding TO yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_correct_geo_base(old_id uuid,new_id uuid,actor_id uuid,published_time timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE old_release record; new_release record; category text;
BEGIN
  PERFORM 1 FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE;
  SELECT * INTO old_release FROM public.catalog_release WHERE release_id=old_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'GEO_CORRECTION_TARGET_MISSING'; END IF;
  SELECT category_code INTO category FROM public.catalog_object WHERE object_id=old_release.object_id FOR UPDATE;
  PERFORM 1 FROM public.catalog_release WHERE release_id IN(old_id,new_id) ORDER BY release_id FOR UPDATE;
  SELECT * INTO old_release FROM public.catalog_release WHERE release_id=old_id;
  SELECT * INTO new_release FROM public.catalog_release WHERE release_id=new_id;
  IF NOT FOUND OR old_id=new_id OR new_release.object_id<>old_release.object_id
    OR new_release.valid_from<>old_release.valid_from
    OR new_release.valid_to IS DISTINCT FROM old_release.valid_to
    OR old_release.status NOT IN('PUBLISHED','INACTIVE')
    OR new_release.status NOT IN('DRAFT','PUBLISHED')
    OR category NOT IN('ADMIN_REGION','PRICE_AREA') OR actor_id IS NULL OR published_time IS NULL THEN
    RAISE EXCEPTION 'GEO_CORRECTION_IDENTITY_CONFLICT';
  END IF;
  IF category='ADMIN_REGION' AND EXISTS(SELECT 1 FROM public.admin_region a JOIN public.admin_region b ON b.release_id=new_id
      WHERE a.release_id=old_id AND (a.region_code,a.region_level,a.parent_region_release_id) IS DISTINCT FROM (b.region_code,b.region_level,b.parent_region_release_id)) THEN
    RAISE EXCEPTION 'GEO_CORRECTION_IDENTITY_CONFLICT';
  END IF;
  IF category='PRICE_AREA' AND EXISTS(SELECT 1 FROM public.price_area a JOIN public.price_area b ON b.release_id=new_id
      WHERE a.release_id=old_id AND a.price_area_code<>b.price_area_code) THEN RAISE EXCEPTION 'GEO_CORRECTION_IDENTITY_CONFLICT'; END IF;
  INSERT INTO public.catalog_geo_base_delete_ticket(transaction_id,release_id,object_id,replacement_release_id)
    VALUES(txid_current(),old_id,old_release.object_id,new_id);
  UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=old_id;
  IF category='ADMIN_REGION' THEN
    UPDATE public.admin_region SET parent_region_release_id=new_id WHERE parent_region_release_id=old_id;
    UPDATE public.region_default_path SET source_region_release_id=new_id WHERE source_region_release_id=old_id;
    UPDATE public.region_default_path SET target_region_release_id=new_id WHERE target_region_release_id=old_id;
    UPDATE public.region_grid_binding SET region_release_id=new_id WHERE region_release_id=old_id;
    UPDATE public.region_price_area_binding SET region_release_id=new_id WHERE region_release_id=old_id;
    UPDATE public.region_resource_binding SET region_release_id=new_id WHERE region_release_id=old_id;
  ELSE
    UPDATE public.region_price_area_binding SET price_area_release_id=new_id WHERE price_area_release_id=old_id;
  END IF;
  DELETE FROM public.catalog_review_publication_release WHERE release_id=old_id;
  DELETE FROM public.catalog_review_publication_candidate WHERE release_id=old_id;
  IF category='ADMIN_REGION' THEN DELETE FROM public.admin_region WHERE release_id=old_id;
  ELSE DELETE FROM public.price_area WHERE release_id=old_id; END IF;
  DELETE FROM public.catalog_release_source WHERE release_id=old_id;
  DELETE FROM public.catalog_release WHERE release_id=old_id;
  UPDATE public.catalog_release SET status='PUBLISHED',published_at=published_time,published_by=actor_id WHERE release_id=new_id;
  DELETE FROM public.catalog_geo_base_delete_ticket WHERE transaction_id=txid_current() AND release_id=old_id;
END;
$$;
ALTER FUNCTION public.catalog_correct_geo_base(uuid,uuid,uuid,timestamptz) OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_correct_geo_base(uuid,uuid,uuid,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_correct_geo_base(uuid,uuid,uuid,timestamptz) TO yhcpower_runtime,yhcpower_app;

-- A newly supplied area has explicit country identity before its first binding.
-- Only this narrow draft action can insert the identity; runtime cannot rewrite it.
CREATE FUNCTION public.catalog_assign_new_price_area_country(area_object uuid, target_country text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE existing_country text;
BEGIN
  PERFORM 1 FROM public.catalog_object WHERE object_id=area_object AND category_code='PRICE_AREA'
    AND scope_type='GLOBAL' AND owner_oem_id IS NULL FOR UPDATE;
  IF NOT FOUND OR target_country !~ '^[A-Z]{2}$' OR NOT EXISTS(
      SELECT 1 FROM public.admin_region ar JOIN public.catalog_release r USING(release_id)
      WHERE ar.region_level='COUNTRY' AND ar.region_code=target_country AND r.status='PUBLISHED')
    OR NOT EXISTS(SELECT 1 FROM public.catalog_release WHERE object_id=area_object AND status='DRAFT')
    OR EXISTS(SELECT 1 FROM public.catalog_release WHERE object_id=area_object AND status<>'DRAFT') THEN
    RAISE EXCEPTION USING MESSAGE='COUNTRY_SCOPE_CONFLICT';
  END IF;
  SELECT country_code INTO existing_country FROM public.catalog_price_area_country WHERE price_area_object_id=area_object;
  IF existing_country IS NOT NULL AND existing_country<>target_country THEN
    RAISE EXCEPTION USING MESSAGE='COUNTRY_SCOPE_CONFLICT';
  END IF;
  INSERT INTO public.catalog_price_area_country(price_area_object_id,country_code)
    VALUES(area_object,target_country) ON CONFLICT(price_area_object_id) DO NOTHING;
END;
$$;
ALTER FUNCTION public.catalog_assign_new_price_area_country(uuid,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_assign_new_price_area_country(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_assign_new_price_area_country(uuid,text) TO yhcpower_runtime;

-- Current GEO stop chooses explicit month attributes; operation timestamps
-- remain fingerprint/audit fields only. Unknown pre-existing gap encodings
-- stop the transaction with their precise identity instead of guessing.
DO $$ DECLARE unresolved uuid; BEGIN
 SELECT absence_id INTO unresolved FROM public.catalog_current_absence
 WHERE category_code IN ('ADMIN_REGION','PRICE_AREA','REGION_PRICE_AREA_BINDING')
   AND (valid_from AT TIME ZONE 'UTC'<>date_trunc('month',valid_from AT TIME ZONE 'UTC')
     OR (valid_to IS NOT NULL AND valid_to AT TIME ZONE 'UTC'<>date_trunc('month',valid_to AT TIME ZONE 'UTC')))
 ORDER BY absence_id LIMIT 1;
 IF unresolved IS NOT NULL THEN RAISE EXCEPTION 'GEO_GAP_MONTH_UNNORMALIZED:%',unresolved; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.catalog_geo_monthly_stop_preview(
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
    month.business_month,month.business_end_month,month.stopped_from_month,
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
    LEFT JOIN public.catalog_release_business_month month USING(release_id)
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
  IF selected.category_code='REGION_PRICE_AREA_BINDING' AND selected.business_month IS NULL THEN
    RAISE EXCEPTION USING MESSAGE='FORMAL_MONTH_UNNORMALIZED';
  END IF;
  blocked:=
    (selected.business_month IS NOT NULL AND selected.business_month>effective_month)
    OR (selected.business_end_month IS NOT NULL AND selected.business_end_month<=effective_month)
    OR (selected.stopped_from_month IS NOT NULL AND selected.stopped_from_month<=effective_month)
    OR EXISTS (
      SELECT 1 FROM public.catalog_release later
      LEFT JOIN public.catalog_release_business_month month USING(release_id)
      WHERE later.object_id=selected.object_id AND later.status='PUBLISHED'
        AND later.release_id<>selected_release_id
        AND coalesce(month.business_month,'0001-01')<=effective_month
        AND (coalesce(month.business_month,'0001-01')>coalesce(selected.business_month,'0001-01')
          OR (month.business_month IS NOT DISTINCT FROM selected.business_month AND later.version>selected.version)))
    OR EXISTS (
      SELECT 1 FROM public.catalog_current_absence gap
      WHERE gap.category_code=selected.category_code
        AND gap.scope_type=selected.scope_type
        AND gap.owner_oem_id IS NOT DISTINCT FROM selected.owner_oem_id
        AND gap.business_key=selected_business_key
        AND gap.valid_from<=stop_from
        AND (gap.valid_to IS NULL OR stop_from<gap.valid_to)
        AND NOT (selected.business_month IS NOT NULL
          AND selected.business_month>=to_char(gap.valid_from AT TIME ZONE 'UTC','YYYY-MM')
          AND selected.release_id<>gap.deleted_release_id));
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

CREATE OR REPLACE FUNCTION public.catalog_stop_geo_monthly(
  selected_release_id uuid, effective_month text,
  expected_fingerprint text, actor_id uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE selected record; preview jsonb; stop_from timestamptz;
  new_absence_id uuid;
BEGIN
  PERFORM revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE;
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
  UPDATE public.catalog_release_business_month SET stopped_from_month=effective_month,stopped_by=actor_id,stopped_at=now()
    WHERE release_id=selected_release_id;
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

-- Keep existing exact-delete impact and confirmation; derive GEO absence
-- boundaries solely from explicit months, never technical release timestamps.
CREATE OR REPLACE FUNCTION public.catalog_geo_binding_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; next_start timestamptz; gap_end timestamptz;
  sources jsonb; other_releases jsonb; refs jsonb; snapshot jsonb;
BEGIN
  SELECT release.*,month.business_month,month.business_end_month,object.scope_type,object.owner_oem_id,
    binding.region_object_id,binding.price_area_object_id,binding.coverage_type,binding.is_default
    INTO target FROM public.catalog_release release
    LEFT JOIN public.catalog_release_business_month month USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    JOIN public.region_price_area_binding_v2 binding USING(release_id)
    WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
      AND release.schema_version='2.0.0' AND object.category_code='REGION_PRICE_AREA_BINDING';
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF target.business_month IS NULL THEN RAISE EXCEPTION USING MESSAGE='FORMAL_MONTH_UNNORMALIZED'; END IF;
  target.valid_from:=(target.business_month||'-01T00:00:00Z')::timestamptz;
  target.valid_to:=(target.business_end_month||'-01T00:00:00Z')::timestamptz;
  SELECT min((month.business_month||'-01T00:00:00Z')::timestamptz) INTO next_start
    FROM public.region_price_area_binding_v2 binding
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_release_business_month month USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    WHERE release.release_id<>target_release_id AND release.status='PUBLISHED'
      AND release.schema_version='2.0.0' AND month.business_month>target.business_month
      AND object.category_code='REGION_PRICE_AREA_BINDING'
      AND object.scope_type=target.scope_type
      AND object.owner_oem_id IS NOT DISTINCT FROM target.owner_oem_id
      AND binding.region_object_id=target.region_object_id
      AND binding.coverage_type=target.coverage_type;
  -- The deleted release may have expired before its next successor. Without
  -- an open gap through that successor, an older release would reappear.
  gap_end:=next_start;
  SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb)
    INTO sources FROM public.catalog_release_source source WHERE source.release_id=target_release_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',release.release_id,
      'status',release.status,'validFrom',release.valid_from) ORDER BY release.valid_from,release.release_id),'[]'::jsonb)
    INTO other_releases FROM public.catalog_release release
    WHERE release.object_id=target.object_id AND release.release_id<>target_release_id;
  refs:=jsonb_build_object(
    'reviewRelease',(SELECT count(*) FROM public.catalog_review_publication_release WHERE release_id=target_release_id),
    'reviewCandidate',(SELECT count(*) FROM public.catalog_review_publication_candidate WHERE release_id=target_release_id),
    'v22Base',(SELECT count(*) FROM public.proxy_tariff_v22_detail WHERE base_release_id=target_release_id));
  snapshot:=jsonb_build_object('target',to_jsonb(target),'sources',sources,
    'otherReleases',other_releases,'references',refs,'nextFormalValidFrom',next_start,'gapValidTo',gap_end);
  RETURN jsonb_build_object('targetReleaseId',target_release_id,'targetObjectId',target.object_id,
    'scopeType',target.scope_type,'ownerOemId',target.owner_oem_id,
    'regionObjectId',target.region_object_id,'coverageType',target.coverage_type,
    'priceAreaObjectId',target.price_area_object_id,'validFrom',target.valid_from,
    'validTo',target.valid_to,'gapValidTo',gap_end,'nextFormalValidFrom',next_start,
    'otherObjectReleases',other_releases,'references',refs,
    'blocked',refs<>'{"reviewRelease":0,"reviewCandidate":0,"v22Base":0}'::jsonb,
    'fingerprint',md5(snapshot::text));
END;
$$;

CREATE OR REPLACE FUNCTION public.catalog_delete_geo_binding_exact(
  target_release_id uuid,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; preview jsonb; deletion_id uuid; gap_end timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT release.object_id,release.valid_from,object.scope_type,object.owner_oem_id,
    binding.region_object_id,binding.coverage_type INTO target
    FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    JOIN public.region_price_area_binding_v2 binding USING(release_id)
    WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
      AND release.schema_version='2.0.0' AND object.category_code='REGION_PRICE_AREA_BINDING';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    jsonb_build_array('GEO_BINDING_FAMILY',target.scope_type,target.owner_oem_id,
      target.region_object_id,target.coverage_type)::text,0));
  PERFORM object_id FROM public.catalog_object WHERE object_id=target.object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=target_release_id FOR UPDATE;
  PERFORM release_id,source_id FROM public.catalog_release_source
    WHERE release_id=target_release_id ORDER BY source_id FOR UPDATE;
  preview:=public.catalog_geo_binding_delete_preview(target_release_id);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  IF (preview->>'blocked')::boolean THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_DEPENDENCIES_REQUIRE_ATOMIC_COMPOSITION';
  END IF;
  gap_end:=(preview->>'gapValidTo')::timestamptz;
  INSERT INTO public.catalog_geo_binding_delete_ticket(transaction_id,release_id,object_id)
    VALUES (pg_catalog.txid_current(),target_release_id,target.object_id);
  UPDATE public.catalog_release SET status='INACTIVE'
    WHERE release_id=target_release_id AND status='PUBLISHED';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.region_price_area_binding_v2 WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release_source WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release WHERE release_id=target_release_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED'; END IF;
  DELETE FROM public.catalog_object object WHERE object.object_id=target.object_id
    AND NOT EXISTS (SELECT 1 FROM public.catalog_release release WHERE release.object_id=object.object_id);
  DELETE FROM public.catalog_geo_binding_delete_ticket
    WHERE transaction_id=pg_catalog.txid_current() AND release_id=target_release_id;
  deletion_id:=pg_catalog.gen_random_uuid();
  INSERT INTO public.catalog_current_absence
    (absence_id,category_code,scope_type,owner_oem_id,business_key,valid_from,
     valid_to,deleted_release_id,deleted_by)
    VALUES (pg_catalog.gen_random_uuid(),'REGION_PRICE_AREA_BINDING',target.scope_type,
      target.owner_oem_id,jsonb_build_object('regionObjectId',target.region_object_id,
        'coverageType',target.coverage_type),(preview->>'validFrom')::timestamptz,gap_end,target_release_id,actor_id);
  INSERT INTO public.catalog_geo_binding_delete_audit
    (deletion_id,target_release_id,target_object_id,region_object_id,coverage_type,
     selection_fingerprint,deleted_by)
    VALUES (deletion_id,target_release_id,target.object_id,target.region_object_id,
      target.coverage_type,expected_fingerprint,actor_id);
  PERFORM * FROM public.bump_catalog_ui_generation(ARRAY['geo-grid','tou-plans','proxy-tariffs']::text[]);
  RETURN jsonb_build_object('status','DELETED','targetReleaseId',target_release_id,
    'targetObjectId',target.object_id,'deletionId',deletion_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.catalog_geo_base_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; dependents jsonb; tou_dependents jsonb;
  tou_v4_dependents jsonb; proxy_dependents jsonb;
  draft_proxy_dependents jsonb;
  retail_dependents jsonb;
  shared_tou_targets jsonb; assigned_tou_sources jsonb;
  blockers jsonb; sources jsonb;
  review_refs jsonb; other_releases jsonb; area_releases jsonb;
  area_payloads jsonb;
  logical_refs jsonb; cross_area_refs jsonb; snapshot jsonb;
  next_start timestamptz; absence_start timestamptz;
BEGIN
  SELECT release.*,object.category_code,object.scope_type,object.owner_oem_id,
    region.region_code,area.price_area_code,
    coalesce(region.region_code,area.price_area_code) AS business_code
    INTO target FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    LEFT JOIN public.admin_region region USING(release_id)
    LEFT JOIN public.price_area area USING(release_id)
    WHERE release.release_id=target_release_id AND release.status='PUBLISHED'
      AND object.category_code IN ('ADMIN_REGION','PRICE_AREA');
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT min((month.business_month||'-01T00:00:00Z')::timestamptz) INTO next_start
    FROM public.catalog_release release
    JOIN public.catalog_release_business_month month USING(release_id)
    WHERE release.object_id=target.object_id AND release.release_id<>target_release_id
      AND release.status='PUBLISHED' AND month.business_month>coalesce(
        (SELECT business_month FROM public.catalog_release_business_month WHERE release_id=target_release_id),'0001-01');
  SELECT coalesce(jsonb_agg(to_jsonb(release) ORDER BY release.valid_from,release.release_id),'[]'::jsonb),
         min(coalesce((month.business_month||'-01T00:00:00Z')::timestamptz,'0001-01-01T00:00:00Z'::timestamptz))
    INTO area_releases,absence_start FROM public.catalog_release release
    LEFT JOIN public.catalog_release_business_month month USING(release_id)
    WHERE release.object_id=target.object_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('release',to_jsonb(release),
      'priceArea',to_jsonb(area),'adminRegion',to_jsonb(region),
      'sources',sources.items) ORDER BY release.valid_from,release.release_id),'[]'::jsonb)
    INTO area_payloads FROM public.catalog_release release
    LEFT JOIN public.price_area area USING(release_id)
    LEFT JOIN public.admin_region region USING(release_id)
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb) AS items
      FROM public.catalog_release_source source WHERE source.release_id=release.release_id) sources
    WHERE release.object_id=target.object_id;
  IF target.category_code='PRICE_AREA' THEN next_start:=NULL; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',binding.release_id,
      'status',release.status,'preview',CASE WHEN release.status='PUBLISHED'
        THEN public.catalog_geo_binding_delete_preview(binding.release_id)
        ELSE jsonb_build_object('release',to_jsonb(release),'object',to_jsonb(object),
          'binding',to_jsonb(binding),'sources',sources.items) END)
      ORDER BY binding.release_id),'[]'::jsonb)
    INTO dependents FROM public.region_price_area_binding_v2 binding
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb) AS items
      FROM public.catalog_release_source source WHERE source.release_id=release.release_id) sources
    WHERE (target.category_code='ADMIN_REGION' AND binding.region_object_id=target.object_id)
       OR (target.category_code='PRICE_AREA' AND binding.price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',plan.release_id,
      'status',release.status,'preview',CASE WHEN release.status='PUBLISHED'
        THEN public.catalog_tou_current_delete_preview(plan.release_id)
        ELSE jsonb_build_object('release',to_jsonb(release),'object',to_jsonb(object),
          'plan',to_jsonb(plan),'periods',periods.items,'sources',sources.items) END)
      ORDER BY release.valid_from,plan.release_id),'[]'::jsonb)
    INTO tou_dependents FROM public.tou_plan_v3 plan
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(period) ORDER BY period.period_order),'[]'::jsonb) AS items
      FROM public.tou_period_v3 period WHERE period.release_id=release.release_id) periods
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb) AS items
      FROM public.catalog_release_source source WHERE source.release_id=release.release_id) sources
    WHERE target.category_code='PRICE_AREA'
      AND (plan.price_area_release_id=target_release_id OR plan.price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',plan.release_id,
      'status',release.status,'preview',CASE WHEN release.status='PUBLISHED'
        THEN public.catalog_tou_v4_current_delete_preview(plan.release_id)
        ELSE jsonb_build_object('release',to_jsonb(release),'object',to_jsonb(object),
          'plan',to_jsonb(plan),'periods',periods.items,'sources',sources.items) END)
      ORDER BY release.valid_from,plan.release_id),'[]'::jsonb)
    INTO tou_v4_dependents FROM public.tou_plan_v4 plan
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(period) ORDER BY period.period_order),'[]'::jsonb) AS items
      FROM public.tou_period_v4 period WHERE period.release_id=release.release_id) periods
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb) AS items
      FROM public.catalog_release_source source WHERE source.release_id=release.release_id) sources
    WHERE target.category_code='PRICE_AREA'
      AND (plan.price_area_release_id=target_release_id OR plan.price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',price.release_id,
      'preview',public.catalog_proxy_v22_delete_preview(price.release_id))
      ORDER BY price.release_id),'[]'::jsonb)
    INTO proxy_dependents FROM public.proxy_tariff_v3 price
    JOIN public.catalog_release release USING(release_id)
    JOIN public.proxy_tariff_v22_detail detail USING(release_id)
    WHERE target.category_code='PRICE_AREA' AND release.status='PUBLISHED'
      AND (price.price_area_release_id=target_release_id OR price.price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'releaseId',release.release_id,'objectId',release.object_id,
      'status',release.status,'release',to_jsonb(release),'object',to_jsonb(object),
      'price',to_jsonb(price),'detail',to_jsonb(detail),
      'rates',rates.items,'components',components.items,'sources',sources.items)
      ORDER BY release.release_id),'[]'::jsonb)
    INTO draft_proxy_dependents FROM public.proxy_tariff_v3 price
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    JOIN public.proxy_tariff_v22_detail detail USING(release_id)
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(rate) ORDER BY rate.tier_code),'[]'::jsonb) AS items
      FROM public.proxy_tariff_rate_v3 rate WHERE rate.release_id=release.release_id) rates
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(component) ORDER BY component.component_code),'[]'::jsonb) AS items
      FROM public.proxy_tariff_component_v3 component WHERE component.release_id=release.release_id) components
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb) AS items
      FROM public.catalog_release_source source WHERE source.release_id=release.release_id) sources
    WHERE target.category_code='PRICE_AREA' AND release.status<>'PUBLISHED'
      AND (price.price_area_release_id=target_release_id OR price.price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('releaseId',price.release_id,
      'status',release.status,'preview',CASE WHEN release.status='PUBLISHED'
        THEN public.catalog_retail_tou_delete_preview(price.release_id)
        ELSE jsonb_build_object('release',to_jsonb(release),'object',to_jsonb(object),
          'price',to_jsonb(price),'rates',rates.items,'sources',sources.items) END)
      ORDER BY price.release_id),'[]'::jsonb)
    INTO retail_dependents FROM public.retail_tou_tariff price
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(rate) ORDER BY rate.tier_code),'[]'::jsonb) AS items
      FROM public.retail_tou_rate rate WHERE rate.release_id=release.release_id) rates
    CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb) AS items
      FROM public.catalog_release_source source WHERE source.release_id=release.release_id) sources
    WHERE target.category_code='PRICE_AREA'
      AND (price.price_area_release_id=target_release_id OR price.price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'targetPriceAreaObjectId',mapping.target_price_area_object_id,
      'sourcePriceAreaObjectId',mapping.source_price_area_object_id,
      'targetPriceAreaCode',area.price_area_code,
      'targetDisplayName',area.display_name)
      ORDER BY mapping.target_price_area_object_id),'[]'::jsonb)
    INTO shared_tou_targets FROM public.tou_price_area_source mapping
    LEFT JOIN LATERAL (
      SELECT candidate.price_area_code,candidate.display_name
      FROM public.catalog_release target_area_release
      JOIN public.price_area candidate USING(release_id)
      WHERE target_area_release.object_id=mapping.target_price_area_object_id
        AND target_area_release.status='PUBLISHED'
      ORDER BY target_area_release.valid_from DESC,target_area_release.version DESC
      LIMIT 1
    ) area ON true
    WHERE target.category_code='PRICE_AREA'
      AND mapping.source_price_area_object_id=target.object_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'targetPriceAreaObjectId',mapping.target_price_area_object_id,
      'sourcePriceAreaObjectId',mapping.source_price_area_object_id,
      'sourcePriceAreaCode',area.price_area_code,
      'sourceDisplayName',area.display_name)
      ORDER BY mapping.source_price_area_object_id),'[]'::jsonb)
    INTO assigned_tou_sources FROM public.tou_price_area_source mapping
    LEFT JOIN LATERAL (
      SELECT candidate.price_area_code,candidate.display_name
      FROM public.catalog_release source_area_release
      JOIN public.price_area candidate USING(release_id)
      WHERE source_area_release.object_id=mapping.source_price_area_object_id
        AND source_area_release.status='PUBLISHED'
      ORDER BY source_area_release.valid_from DESC,source_area_release.version DESC
      LIMIT 1
    ) area ON true
    WHERE target.category_code='PRICE_AREA'
      AND mapping.target_price_area_object_id=target.object_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'dependentReleaseId',detail.release_id,
      'dependentPriceAreaObjectId',price.price_area_object_id,
      'baseReleaseId',detail.base_release_id)
      ORDER BY detail.release_id),'[]'::jsonb)
    INTO cross_area_refs FROM public.proxy_tariff_v22_detail detail
    JOIN public.proxy_tariff_v3 price USING(release_id)
    WHERE target.category_code='PRICE_AREA'
      AND price.price_area_object_id<>target.object_id
      AND detail.base_release_id IN (
        SELECT release_id FROM public.catalog_release WHERE object_id=target.object_id
        UNION SELECT release_id FROM public.tou_plan_v3
          WHERE price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.tou_plan_v4
          WHERE price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.proxy_tariff_v3
          WHERE price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.retail_tou_tariff
          WHERE price_area_object_id=target.object_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('table',kind,'count',amount)
      ORDER BY kind),'[]'::jsonb) INTO blockers FROM (
    SELECT 'otherObjectReleases' AS kind,count(*) AS amount FROM public.catalog_release
      WHERE target.category_code='ADMIN_REGION'
        AND object_id=target.object_id AND release_id<>target_release_id
    UNION ALL SELECT 'childRegions',count(*) FROM public.admin_region
      WHERE target.category_code='ADMIN_REGION' AND parent_region_release_id=target_release_id
    UNION ALL SELECT 'defaultPaths',count(*) FROM public.region_default_path
      WHERE target.category_code='ADMIN_REGION' AND (source_region_release_id=target_release_id OR target_region_release_id=target_release_id)
    UNION ALL SELECT 'gridBindings',count(*) FROM public.region_grid_binding
      WHERE target.category_code='ADMIN_REGION' AND region_release_id=target_release_id
    UNION ALL SELECT 'legacyAreaBindings',count(*) FROM public.region_price_area_binding
      WHERE (target.category_code='ADMIN_REGION' AND region_release_id=target_release_id)
         OR (target.category_code='PRICE_AREA' AND price_area_release_id IN
           (SELECT release_id FROM public.catalog_release WHERE object_id=target.object_id))
    UNION ALL SELECT 'resourceBindings',count(*) FROM public.region_resource_binding
      WHERE target.category_code='ADMIN_REGION' AND region_release_id=target_release_id
    UNION ALL SELECT 'legacyTou',count(*) FROM public.tou_plan
      WHERE target.category_code='ADMIN_REGION' AND region_release_id=target_release_id
    UNION ALL SELECT 'legacyProxy',count(*) FROM public.proxy_tariff
      WHERE target.category_code='ADMIN_REGION' AND region_release_id=target_release_id
    UNION ALL SELECT 'touV2',count(*) FROM public.tou_plan_v2
      WHERE target.category_code='ADMIN_REGION' AND region_release_id=target_release_id
    UNION ALL SELECT 'proxyV2',count(*) FROM public.proxy_tariff_v2
      WHERE target.category_code='ADMIN_REGION' AND region_release_id=target_release_id
    UNION ALL SELECT 'unsupportedProxy',count(*) FROM public.proxy_tariff_v3 price
      LEFT JOIN public.proxy_tariff_v22_detail detail USING(release_id)
      WHERE target.category_code='PRICE_AREA' AND detail.release_id IS NULL
        AND (price.price_area_release_id=target_release_id OR price.price_area_object_id=target.object_id)
  ) refs WHERE amount>0;
  SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source.source_id),'[]'::jsonb)
    INTO sources FROM public.catalog_release_source source WHERE source.release_id=target_release_id;
  SELECT jsonb_build_object(
    'reviewRelease',coalesce((SELECT jsonb_agg(to_jsonb(member) ORDER BY member.release_id)
      FROM public.catalog_review_publication_release member
      WHERE member.release_id IN (
        SELECT release_id FROM public.catalog_release WHERE object_id=target.object_id
        UNION SELECT release_id FROM public.region_price_area_binding_v2
          WHERE (target.category_code='ADMIN_REGION' AND region_object_id=target.object_id)
             OR (target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id)
        UNION SELECT release_id FROM public.tou_plan_v3
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.tou_plan_v4
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.proxy_tariff_v3
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.retail_tou_tariff
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id)),'[]'::jsonb),
    'reviewCandidate',coalesce((SELECT jsonb_agg(to_jsonb(member) ORDER BY member.release_id)
      FROM public.catalog_review_publication_candidate member
      WHERE member.release_id IN (
        SELECT release_id FROM public.catalog_release WHERE object_id=target.object_id
        UNION SELECT release_id FROM public.region_price_area_binding_v2
          WHERE (target.category_code='ADMIN_REGION' AND region_object_id=target.object_id)
             OR (target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id)
        UNION SELECT release_id FROM public.tou_plan_v3
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.tou_plan_v4
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.proxy_tariff_v3
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id
        UNION SELECT release_id FROM public.retail_tou_tariff
          WHERE target.category_code='PRICE_AREA' AND price_area_object_id=target.object_id)),'[]'::jsonb))
    INTO review_refs;
  SELECT coalesce(jsonb_agg(to_jsonb(release) ORDER BY release.version),'[]'::jsonb)
    INTO other_releases FROM public.catalog_release release
    WHERE release.object_id=target.object_id AND release.release_id<>target_release_id;
  SELECT jsonb_build_object(
    'touV4Boundary',coalesce((SELECT jsonb_agg(to_jsonb(boundary) ORDER BY boundary.boundary_id)
      FROM public.tou_v4_boundary boundary
      WHERE target.category_code='PRICE_AREA' AND boundary.target_price_area_object_id=target.object_id),'[]'::jsonb),
    'touMonthlyStop',coalesce((SELECT jsonb_agg(to_jsonb(stop) ORDER BY stop.stop_id)
      FROM public.catalog_tou_monthly_stop stop
      WHERE target.category_code='PRICE_AREA' AND stop.source_price_area_object_id=target.object_id),'[]'::jsonb))
    INTO logical_refs;
  snapshot:=jsonb_build_object('target',to_jsonb(target),'dependents',dependents,
    'touDependents',tou_dependents,'touV4Dependents',tou_v4_dependents,
    'proxyDependents',proxy_dependents,
    'draftProxyDependents',draft_proxy_dependents,
    'retailDependents',retail_dependents,
    'sharedTouTargets',shared_tou_targets,
    'assignedTouSources',assigned_tou_sources,
    'blockers',blockers,'sources',sources,'reviewRefs',review_refs,
    'otherObjectReleases',other_releases,'areaReleases',area_releases,
    'areaPayloads',area_payloads,
    'logicalRefs',logical_refs,'crossAreaRefs',cross_area_refs,
    'absenceValidFrom',absence_start,
    'gapValidTo',next_start);
  RETURN jsonb_build_object('targetReleaseId',target_release_id,
    'targetObjectId',target.object_id,'categoryCode',target.category_code,
    'businessCode',target.business_code,
    'scopeType',target.scope_type,
    'ownerOemId',target.owner_oem_id,'validFrom',target.valid_from,
    'gapValidTo',next_start,'absenceValidFrom',absence_start,
    'otherObjectReleases',other_releases,
    'areaPayloads',area_payloads,
    'areaReleaseIds',coalesce((SELECT jsonb_agg(item.value->'release_id')
      FROM jsonb_array_elements(area_releases) item(value)),'[]'::jsonb),
    'dependentReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(dependents) item(value)),'[]'::jsonb),
    'dependentTouReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(tou_dependents) item(value)
      WHERE item.value->>'status'='PUBLISHED'),'[]'::jsonb),
    'dependentDraftTouReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(tou_dependents) item(value)
      WHERE item.value->>'status'<>'PUBLISHED'),'[]'::jsonb),
    'dependentTouV4ReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(tou_v4_dependents) item(value)
      WHERE item.value->>'status'='PUBLISHED'),'[]'::jsonb),
    'dependentDraftTouV4ReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(tou_v4_dependents) item(value)
      WHERE item.value->>'status'<>'PUBLISHED'),'[]'::jsonb),
    'dependentProxyReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(proxy_dependents) item(value)),'[]'::jsonb),
    'dependentDraftProxyReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(draft_proxy_dependents) item(value)),'[]'::jsonb),
    'dependentRetailReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(retail_dependents) item(value)
      WHERE item.value->>'status'='PUBLISHED'),'[]'::jsonb),
    'dependentDraftRetailReleaseIds',coalesce((SELECT jsonb_agg(item.value->'releaseId')
      FROM jsonb_array_elements(retail_dependents) item(value)
      WHERE item.value->>'status'<>'PUBLISHED'),'[]'::jsonb),
    'affectedTouTargetPriceAreaObjectIds',coalesce((SELECT jsonb_agg(item.value->'targetPriceAreaObjectId')
      FROM jsonb_array_elements(shared_tou_targets) item(value)),'[]'::jsonb),
    'assignedTouSourcePriceAreaObjectIds',coalesce((SELECT jsonb_agg(item.value->'sourcePriceAreaObjectId')
      FROM jsonb_array_elements(assigned_tou_sources) item(value)),'[]'::jsonb),
    'dependentBindings',dependents,'blockers',blockers,'references',review_refs,
    'dependentTouPlans',tou_dependents,'dependentTouV4Plans',tou_v4_dependents,
    'dependentProxyGroups',proxy_dependents,
    'dependentDraftProxies',draft_proxy_dependents,
    'dependentRetailTariffs',retail_dependents,
    'affectedTouTargets',shared_tou_targets,
    'assignedTouSources',assigned_tou_sources,
    'crossAreaReferences',cross_area_refs,
    'logicalReferences',logical_refs,
    'blocked',jsonb_array_length(blockers)>0
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(tou_dependents) item(value)
        WHERE item.value->>'status'='PUBLISHED' AND (
           item.value->'preview'->>'validFromAligned' IS DISTINCT FROM 'true'
           OR item.value->'preview'->>'validToAligned' IS DISTINCT FROM 'true'))
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(tou_v4_dependents) item(value)
        WHERE item.value->>'status'='PUBLISHED'
          AND (item.value->'preview'->>'blocked')::boolean IS DISTINCT FROM false)
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(proxy_dependents) item(value)
        WHERE item.value->'preview'->>'v22Only' IS DISTINCT FROM 'true'
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(item.value->'preview'->'rows') row_item(value)
             WHERE row_item.value->>'priceAreaObjectId' IS DISTINCT FROM target.object_id::text))
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(retail_dependents) item(value)
        WHERE item.value->>'status'='PUBLISHED'
          AND item.value->'preview' IS NULL),
    'fingerprint',md5(snapshot::text));
END;
$$;

INSERT INTO public.schema_migration(version) VALUES ('000040_catalog_geo_current_alignment');
COMMIT;
