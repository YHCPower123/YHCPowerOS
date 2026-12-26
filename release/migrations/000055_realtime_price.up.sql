BEGIN;

-- One owned payload per independent node and exact business month. Hourly
-- originals and their derived summary are published/deleted in one transaction.
CREATE TABLE public.realtime_price_month (
  release_id uuid PRIMARY KEY REFERENCES public.catalog_release(release_id),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
  node_id uuid GENERATED ALWAYS AS ((payload->>'nodeId')::uuid) STORED NOT NULL,
  region_object_id uuid GENERATED ALWAYS AS ((payload->>'regionObjectId')::uuid) STORED NOT NULL,
  country_code text GENERATED ALWAYS AS (payload->>'countryCode') STORED NOT NULL,
  billing_period text GENERATED ALWAYS AS (payload->>'billingPeriod') STORED NOT NULL,
  CHECK(country_code ~ '^[A-Z]{2}$'),
  CHECK(billing_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CHECK(payload->>'energyUnit'='CNY/kWh' AND payload->>'policyVersion'='SPOT_BANDING_V1'
    AND payload->>'rounding'='HALF_UP_6'),
  CHECK(jsonb_typeof(payload->'hourly')='array' AND jsonb_array_length(payload->'hourly') BETWEEN 1 AND 744),
  CHECK(jsonb_typeof(payload->'summary')='object' AND payload->'summary'->>'yearMonth'=billing_period),
  CHECK(payload->>'sourceKind' IN ('SIMULATED_REFERENCE','CLEANED_REFERENCE','USER_UPLOADED')),
  CHECK(payload->>'inputSha256' ~ '^[0-9a-f]{64}$' AND payload->>'sourceSha256' ~ '^[0-9a-f]{64}$')
);
CREATE INDEX realtime_price_node_month_idx ON public.realtime_price_month(country_code,node_id,billing_period);
CREATE INDEX realtime_price_region_month_idx ON public.realtime_price_month(country_code,region_object_id,billing_period);
ALTER TABLE public.realtime_price_month OWNER TO yhcpower_app;
REVOKE ALL ON public.realtime_price_month FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.realtime_price_month TO yhcpower_runtime;
GRANT SELECT,UPDATE,DELETE ON public.realtime_price_month TO yhcpower_catalog_delete_owner;

ALTER TABLE public.catalog_ui_generation DROP CONSTRAINT catalog_ui_generation_catalog_type_check;
ALTER TABLE public.catalog_ui_generation ADD CONSTRAINT catalog_ui_generation_catalog_type_check
  CHECK(catalog_type IN ('geo-grid','tou-plans','proxy-tariffs','retail-tou-tariffs','realtime-tariffs'));
INSERT INTO public.catalog_ui_generation(catalog_type,generation,source_updated_at)
  VALUES('realtime-tariffs',1,statement_timestamp());
CREATE OR REPLACE FUNCTION public.bump_catalog_ui_generation(p_catalog_types text[])
RETURNS TABLE(catalog_type text,generation bigint,source_updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE requested_type text;
BEGIN
  IF p_catalog_types IS NULL OR cardinality(p_catalog_types)=0 OR EXISTS(
    SELECT 1 FROM unnest(p_catalog_types) AS value(catalog_type)
    LEFT JOIN public.catalog_ui_generation known ON known.catalog_type=value.catalog_type
    WHERE value.catalog_type IS NULL OR known.catalog_type IS NULL) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_UI_GENERATION_TYPE_INVALID';
  END IF;
  FOR requested_type IN SELECT DISTINCT value.catalog_type FROM unnest(p_catalog_types) AS value(catalog_type)
    ORDER BY value.catalog_type LOOP
    PERFORM target.generation FROM public.catalog_ui_generation target WHERE target.catalog_type=requested_type FOR UPDATE;
    UPDATE public.catalog_ui_generation target SET generation=target.generation+1,source_updated_at=statement_timestamp()
      WHERE target.catalog_type=requested_type;
  END LOOP;
  RETURN QUERY SELECT target.catalog_type,target.generation,target.source_updated_at
    FROM public.catalog_ui_generation target WHERE target.catalog_type=ANY(p_catalog_types)
    ORDER BY CASE target.catalog_type WHEN 'geo-grid' THEN 1 WHEN 'tou-plans' THEN 2
      WHEN 'proxy-tariffs' THEN 3 WHEN 'retail-tou-tariffs' THEN 4 WHEN 'realtime-tariffs' THEN 5 END;
END;
$$;

CREATE TABLE public.catalog_spot_delete_ticket (
  transaction_id bigint NOT NULL,release_id uuid NOT NULL,object_id uuid NOT NULL,
  PRIMARY KEY(transaction_id,release_id)
);
ALTER TABLE public.catalog_spot_delete_ticket OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON public.catalog_spot_delete_ticket FROM PUBLIC,yhcpower_runtime,yhcpower_app;
CREATE FUNCTION public.catalog_spot_delete_ticketed(target_release_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM public.catalog_spot_delete_ticket ticket
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object ON object.object_id=release.object_id
    WHERE ticket.transaction_id=txid_current() AND ticket.release_id=target_release_id
      AND ticket.object_id=release.object_id AND release.status='INACTIVE'
      AND release.schema_version='1.0.0' AND object.category_code='REALTIME_TARIFF')
$$;
ALTER FUNCTION public.catalog_spot_delete_ticketed(uuid) OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_spot_delete_ticketed(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_spot_delete_ticketed(uuid) TO yhcpower_app;

CREATE FUNCTION public.catalog_spot_ticket_commit_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.catalog_spot_delete_ticket WHERE transaction_id=NEW.transaction_id) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TICKET_NOT_CLEARED';
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.catalog_spot_ticket_commit_guard() OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_spot_ticket_commit_guard() FROM PUBLIC,yhcpower_runtime,yhcpower_app;
CREATE CONSTRAINT TRIGGER catalog_spot_ticket_commit_trigger AFTER INSERT ON public.catalog_spot_delete_ticket
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.catalog_spot_ticket_commit_guard();

-- Preserve all existing category tickets. The new path grants no access to
-- proxy/TOU/GEO/retail business values and cannot leave an inactive shadow.
CREATE OR REPLACE FUNCTION public.catalog_proxy_v22_exact_delete_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE current_status text;
BEGIN
  IF TG_TABLE_NAME='catalog_object' THEN
    IF (
      (OLD.category_code='PROXY_TARIFF' AND EXISTS(SELECT 1 FROM public.catalog_proxy_v22_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id))
      OR (OLD.category_code='TOU_PLAN' AND EXISTS(SELECT 1 FROM public.catalog_tou_exact_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id))
      OR (OLD.category_code='REGION_PRICE_AREA_BINDING' AND EXISTS(SELECT 1 FROM public.catalog_geo_binding_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id))
      OR (OLD.category_code='RETAIL_TOU_TARIFF' AND EXISTS(SELECT 1 FROM public.catalog_retail_tou_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id))
      OR (OLD.category_code IN ('ADMIN_REGION','PRICE_AREA') AND EXISTS(SELECT 1 FROM public.catalog_geo_base_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id))
      OR (OLD.category_code='REALTIME_TARIFF' AND EXISTS(SELECT 1 FROM public.catalog_spot_delete_ticket ticket
        WHERE ticket.transaction_id=txid_current() AND ticket.object_id=OLD.object_id))
    ) AND NOT EXISTS(SELECT 1 FROM public.catalog_release WHERE object_id=OLD.object_id) THEN RETURN OLD; END IF;
    RAISE EXCEPTION USING MESSAGE='CATALOG_OBJECT_IMMUTABLE';
  END IF;
  SELECT status INTO current_status FROM public.catalog_release WHERE release_id=OLD.release_id;
  IF current_status='DRAFT' THEN RETURN OLD; END IF;
  IF public.catalog_proxy_v22_delete_ticketed(OLD.release_id)
    OR public.catalog_tou_exact_delete_ticketed(OLD.release_id)
    OR public.catalog_geo_binding_delete_ticketed(OLD.release_id)
    OR public.catalog_retail_tou_delete_ticketed(OLD.release_id)
    OR public.catalog_geo_base_delete_ticketed(OLD.release_id)
    OR public.catalog_spot_delete_ticketed(OLD.release_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
END;
$$;
GRANT SELECT ON public.catalog_spot_delete_ticket TO yhcpower_app;
CREATE TRIGGER realtime_price_immutable_trigger BEFORE INSERT OR UPDATE ON public.realtime_price_month
  FOR EACH ROW EXECUTE FUNCTION public.proxy_tariff_v22_immutable_payload();
CREATE TRIGGER realtime_price_exact_delete_trigger BEFORE DELETE ON public.realtime_price_month
  FOR EACH ROW EXECUTE FUNCTION public.catalog_proxy_v22_exact_delete_guard();

CREATE FUNCTION public.catalog_spot_publish_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; boundary record;
BEGIN
  IF NEW.status<>'PUBLISHED' OR OLD.status<>'DRAFT' THEN RETURN NEW; END IF;
  SELECT object.category_code,object.scope_type,object.owner_oem_id,price.* INTO target
    FROM public.catalog_object object JOIN public.realtime_price_month price ON price.node_id=object.object_id
    WHERE object.object_id=NEW.object_id AND price.release_id=NEW.release_id;
  IF NOT FOUND THEN
    IF EXISTS(SELECT 1 FROM public.catalog_object WHERE object_id=NEW.object_id AND category_code='REALTIME_TARIFF') THEN
      RAISE EXCEPTION USING MESSAGE='SPOT_PAYLOAD_REQUIRED';
    END IF;
    RETURN NEW;
  END IF;
  IF target.category_code<>'REALTIME_TARIFF' OR NEW.schema_version<>'1.0.0'
    OR target.country_code IS DISTINCT FROM public.catalog_country_code_for_region(target.region_object_id)
    OR NOT EXISTS(SELECT 1 FROM public.admin_region region JOIN public.catalog_release release USING(release_id)
      WHERE release.object_id=target.region_object_id AND release.status='PUBLISHED'
        AND region.region_level IN ('PROVINCE','CITY','COUNTY')) THEN
    RAISE EXCEPTION USING MESSAGE='COUNTRY_SCOPE_CONFLICT';
  END IF;
  SELECT * INTO boundary FROM public.catalog_release_business_month WHERE release_id=NEW.release_id;
  IF boundary.business_month IS DISTINCT FROM target.billing_period
    OR boundary.business_end_month IS DISTINCT FROM to_char(to_date(target.billing_period||'-01','YYYY-MM-DD')+interval '1 month','YYYY-MM') THEN
    RAISE EXCEPTION USING MESSAGE='SPOT_MONTH_MISMATCH';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array('REALTIME_TARIFF',target.scope_type,
    target.owner_oem_id,target.country_code,target.node_id,target.billing_period)::text,0));
  IF EXISTS(SELECT 1 FROM public.realtime_price_month price JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object ON object.object_id=release.object_id
    WHERE price.release_id<>NEW.release_id AND release.status IN ('PUBLISHED','INACTIVE')
      AND price.node_id=target.node_id AND price.country_code=target.country_code
      AND price.billing_period=target.billing_period AND object.scope_type=target.scope_type
      AND object.owner_oem_id IS NOT DISTINCT FROM target.owner_oem_id) THEN
    RAISE EXCEPTION USING MESSAGE='CURRENT_FORMAL_VALUE_CONFLICT',ERRCODE='23505';
  END IF;
  IF EXISTS(SELECT 1 FROM public.realtime_price_month price JOIN public.catalog_release release USING(release_id)
    WHERE price.node_id=target.node_id AND release.status='PUBLISHED'
      AND (price.region_object_id<>target.region_object_id OR price.country_code<>target.country_code)) THEN
    RAISE EXCEPTION USING MESSAGE='SPOT_NODE_REGION_CONFLICT';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.catalog_spot_publish_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_spot_publish_guard() FROM PUBLIC,yhcpower_runtime;
CREATE TRIGGER catalog_spot_publish_guard_trigger BEFORE UPDATE OF status ON public.catalog_release
  FOR EACH ROW EXECUTE FUNCTION public.catalog_spot_publish_guard();

CREATE FUNCTION public.catalog_spot_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE snapshot jsonb;
BEGIN
  SELECT jsonb_build_object('release',to_jsonb(release),'object',to_jsonb(object),'payload',price.payload,
    'boundary',to_jsonb(boundary),'sources',(SELECT coalesce(jsonb_agg(to_jsonb(source) ORDER BY source_id),'[]'::jsonb)
      FROM public.catalog_release_source source WHERE source.release_id=target_release_id)) INTO snapshot
    FROM public.catalog_release release JOIN public.catalog_object object USING(object_id)
    JOIN public.realtime_price_month price USING(release_id)
    JOIN public.catalog_release_business_month boundary USING(release_id)
    WHERE release.release_id=target_release_id AND release.status IN ('DRAFT','PUBLISHED')
      AND object.category_code='REALTIME_TARIFF' AND release.schema_version='1.0.0';
  IF snapshot IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('targetReleaseId',target_release_id,'targetObjectId',snapshot->'object'->>'object_id',
    'nodeId',snapshot->'payload'->>'nodeId','countryCode',snapshot->'payload'->>'countryCode',
    'billingPeriod',snapshot->'payload'->>'billingPeriod','fingerprint',md5(snapshot::text));
END;
$$;
ALTER FUNCTION public.catalog_spot_delete_preview(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_spot_delete_preview(uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_spot_delete_preview(uuid) TO yhcpower_app,yhcpower_catalog_delete_owner,yhcpower_runtime;
CREATE FUNCTION public.catalog_delete_spot_exact(target_release_id uuid,expected_fingerprint text,actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record; preview jsonb;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_REQUIRES_READ_COMMITTED';
  END IF;
  PERFORM revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE;
  SELECT release.object_id INTO target FROM public.catalog_release release
    JOIN public.catalog_object object USING(object_id)
    WHERE release.release_id=target_release_id AND release.status IN ('DRAFT','PUBLISHED') AND object.category_code='REALTIME_TARIFF';
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_TARGET_NOT_FOUND'; END IF;
  PERFORM object_id FROM public.catalog_object WHERE object_id=target.object_id FOR UPDATE;
  PERFORM release_id FROM public.catalog_release WHERE release_id=target_release_id FOR UPDATE;
  PERFORM release_id FROM public.realtime_price_month WHERE release_id=target_release_id FOR UPDATE;
  PERFORM source_id FROM public.catalog_release_source WHERE release_id=target_release_id ORDER BY source_id FOR UPDATE;
  preview:=public.catalog_spot_delete_preview(target_release_id);
  IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_DELETE_SELECTION_CHANGED';
  END IF;
  INSERT INTO public.catalog_spot_delete_ticket VALUES(txid_current(),target_release_id,target.object_id);
  UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=target_release_id AND status='PUBLISHED';
  DELETE FROM public.realtime_price_month WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release_source WHERE release_id=target_release_id;
  DELETE FROM public.catalog_release WHERE release_id=target_release_id;
  DELETE FROM public.catalog_object object WHERE object.object_id=target.object_id
    AND NOT EXISTS(SELECT 1 FROM public.catalog_release WHERE object_id=target.object_id);
  DELETE FROM public.catalog_spot_delete_ticket WHERE transaction_id=txid_current() AND release_id=target_release_id;
  PERFORM * FROM public.bump_catalog_ui_generation(ARRAY['realtime-tariffs']::text[]);
  RETURN jsonb_build_object('status','DELETED','targetReleaseId',target_release_id,
    'targetObjectId',target.object_id,'deletedBy',actor_id);
END;
$$;
ALTER FUNCTION public.catalog_delete_spot_exact(uuid,text,uuid) OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_delete_spot_exact(uuid,text,uuid) FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_delete_spot_exact(uuid,text,uuid) TO yhcpower_app,yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES('000055_realtime_price');
COMMIT;
