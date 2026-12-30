BEGIN;
-- Only one new payload table. Existing policy payloads and business rows are untouched.
CREATE TABLE public.storage_revenue_reference (
 release_id uuid PRIMARY KEY REFERENCES public.catalog_release(release_id) ON DELETE CASCADE,
 payload jsonb NOT NULL,
 country_code text GENERATED ALWAYS AS (payload->>'countryCode') STORED NOT NULL,
 region_object_id uuid GENERATED ALWAYS AS ((payload->>'regionObjectId')::uuid) STORED NOT NULL,
 project_type text GENERATED ALWAYS AS (payload->>'projectType') STORED NOT NULL,
 -- Transaction-local deletion authorization, not a business field or historical data source.
 delete_transaction_id bigint,
 CHECK(jsonb_typeof(payload)='object'),
 CHECK(payload ?& ARRAY['countryCode','regionObjectId','displayName','projectType','effectiveFromMonth','effectiveToMonthExclusive','capacityPriceCnyPerKwYear','peakReferenceDurationHours','leasePriceCnyPerKwhYear','peakServicePriceCnyPerKwh','frequencyMileagePriceCnyPerKw','frequencyPerformanceMode','leasedCapacityPaymentRule','peakServiceResourceRule','frequencyServiceResourceRule','peakServiceStackingRule','frequencyServiceStackingRule']),
 CHECK(payload-ARRAY['countryCode','regionObjectId','displayName','projectType','effectiveFromMonth','effectiveToMonthExclusive','capacityPriceCnyPerKwYear','peakReferenceDurationHours','leasePriceCnyPerKwhYear','peakServicePriceCnyPerKwh','frequencyMileagePriceCnyPerKw','frequencyPerformanceMode','leasedCapacityPaymentRule','peakServiceResourceRule','frequencyServiceResourceRule','peakServiceStackingRule','frequencyServiceStackingRule']='{}'::jsonb),
 CHECK(country_code ~ '^[A-Z]{2}$'),
 CHECK(project_type='UTILITY_SCALE')
);
ALTER TABLE public.storage_revenue_reference OWNER TO yhcpower_app;
CREATE INDEX storage_revenue_province_idx ON public.storage_revenue_reference(country_code,region_object_id,project_type);
REVOKE ALL ON public.storage_revenue_reference FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,DELETE ON public.storage_revenue_reference TO yhcpower_runtime;
GRANT INSERT(release_id,payload),UPDATE(payload) ON public.storage_revenue_reference TO yhcpower_runtime;
GRANT SELECT,DELETE,UPDATE(delete_transaction_id) ON public.storage_revenue_reference TO yhcpower_catalog_delete_owner;

CREATE FUNCTION public.storage_revenue_payload_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $guard$
DECLARE r record; key text; value jsonb; selected_id uuid;
BEGIN
 selected_id:=CASE WHEN TG_OP='DELETE' THEN OLD.release_id ELSE NEW.release_id END;
 IF TG_OP='DELETE' AND OLD.delete_transaction_id=txid_current() THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' AND current_user='yhcpower_catalog_delete_owner'
   AND NEW.release_id=OLD.release_id AND NEW.payload=OLD.payload
   AND NEW.delete_transaction_id=txid_current() THEN RETURN NEW; END IF;
 SELECT cr.*,co.category_code INTO r FROM public.catalog_release cr JOIN public.catalog_object co USING(object_id)
   WHERE cr.release_id=selected_id FOR UPDATE OF cr;
 IF r.status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'STORAGE_PUBLISHED_IMMUTABLE'; END IF;
 IF r.category_code<>'STORAGE_REVENUE_REFERENCE' OR r.schema_version<>'1.0.0' THEN RAISE EXCEPTION 'STORAGE_SCHEMA_INVALID'; END IF;
 IF TG_OP='UPDATE' AND (NEW.release_id<>OLD.release_id OR NEW.delete_transaction_id IS DISTINCT FROM OLD.delete_transaction_id) THEN RAISE EXCEPTION 'STORAGE_IDENTITY_IMMUTABLE'; END IF;
 IF TG_OP<>'DELETE' THEN
  IF NEW.delete_transaction_id IS NOT NULL THEN RAISE EXCEPTION 'STORAGE_DELETE_TICKET_FORBIDDEN'; END IF;
  IF jsonb_typeof(NEW.payload->'displayName') IS DISTINCT FROM 'string' OR length(btrim(NEW.payload->>'displayName')) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'STORAGE_NAME_INVALID'; END IF;
  IF (NEW.payload->>'effectiveFromMonth') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'STORAGE_MONTH_INVALID'; END IF;
  PERFORM ((NEW.payload->>'effectiveFromMonth')||'-01')::date;
  IF NEW.payload->'effectiveToMonthExclusive'<>'null'::jsonb THEN
   IF jsonb_typeof(NEW.payload->'effectiveToMonthExclusive')<>'string' OR (NEW.payload->>'effectiveToMonthExclusive')!~'^[0-9]{4}-(0[1-9]|1[0-2])$'
      OR NEW.payload->>'effectiveToMonthExclusive'<=NEW.payload->>'effectiveFromMonth' THEN RAISE EXCEPTION 'STORAGE_MONTH_INVALID'; END IF;
   PERFORM ((NEW.payload->>'effectiveToMonthExclusive')||'-01')::date;
  END IF;
  FOREACH key IN ARRAY ARRAY['capacityPriceCnyPerKwYear','peakReferenceDurationHours','leasePriceCnyPerKwhYear','peakServicePriceCnyPerKwh','frequencyMileagePriceCnyPerKw'] LOOP
   value:=NEW.payload->key;
   IF value<>'null'::jsonb AND (jsonb_typeof(value)<>'string' OR (NEW.payload->>key)!~'^[0-9]{1,30}(\.[0-9]{1,24})?$') THEN RAISE EXCEPTION 'STORAGE_AMOUNT_INVALID'; END IF;
  END LOOP;
  IF NEW.payload->'peakReferenceDurationHours'<>'null'::jsonb AND (NEW.payload->>'peakReferenceDurationHours')::numeric<=0 THEN RAISE EXCEPTION 'STORAGE_DURATION_INVALID'; END IF;
  IF NEW.payload->'frequencyPerformanceMode'<>'null'::jsonb AND NEW.payload->>'frequencyPerformanceMode' NOT IN ('NONE','SEPARATE','INCLUDED_IN_PRICE') THEN RAISE EXCEPTION 'STORAGE_RULE_INVALID'; END IF;
  IF NEW.payload->'leasedCapacityPaymentRule'<>'null'::jsonb AND NEW.payload->>'leasedCapacityPaymentRule' NOT IN ('ELIGIBLE','INELIGIBLE') THEN RAISE EXCEPTION 'STORAGE_RULE_INVALID'; END IF;
  FOREACH key IN ARRAY ARRAY['peakServiceResourceRule','frequencyServiceResourceRule'] LOOP
   IF NEW.payload->key<>'null'::jsonb AND NEW.payload->>key<>'DEDICATED' THEN RAISE EXCEPTION 'STORAGE_RULE_INVALID'; END IF;
  END LOOP;
  FOREACH key IN ARRAY ARRAY['peakServiceStackingRule','frequencyServiceStackingRule'] LOOP
   IF NEW.payload->key<>'null'::jsonb AND NEW.payload->>key NOT IN ('ALLOWED','NOT_ALLOWED') THEN RAISE EXCEPTION 'STORAGE_RULE_INVALID'; END IF;
  END LOOP;
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;
$guard$;
ALTER FUNCTION public.storage_revenue_payload_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.storage_revenue_payload_guard() FROM PUBLIC;
CREATE TRIGGER storage_revenue_payload_guard BEFORE INSERT OR UPDATE OR DELETE ON public.storage_revenue_reference
 FOR EACH ROW EXECUTE FUNCTION public.storage_revenue_payload_guard();

CREATE FUNCTION public.storage_revenue_publish_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $guard$
DECLARE p public.storage_revenue_reference%ROWTYPE; bm record;
BEGIN
 IF NEW.status<>'PUBLISHED' OR OLD.status<>'DRAFT' OR NOT EXISTS(SELECT 1 FROM public.catalog_object WHERE object_id=NEW.object_id AND category_code='STORAGE_REVENUE_REFERENCE') THEN RETURN NEW; END IF;
 PERFORM revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE;
 SELECT * INTO p FROM public.storage_revenue_reference WHERE release_id=NEW.release_id;
 SELECT * INTO bm FROM public.catalog_release_business_month WHERE release_id=NEW.release_id;
 IF p.release_id IS NULL OR NEW.schema_version<>'1.0.0' OR bm.business_month IS DISTINCT FROM p.payload->>'effectiveFromMonth'
    OR NEW.valid_from IS DISTINCT FROM ((p.payload->>'effectiveFromMonth')||'-01T00:00:00Z')::timestamptz THEN RAISE EXCEPTION 'STORAGE_PAYLOAD_REQUIRED'; END IF;
 IF public.catalog_country_code_for_region(p.region_object_id) IS DISTINCT FROM p.country_code OR NOT EXISTS(
   SELECT 1 FROM public.admin_region ar JOIN public.catalog_release cr USING(release_id)
   WHERE cr.object_id=p.region_object_id AND cr.status='PUBLISHED' AND ar.region_level='PROVINCE' AND ar.active) THEN RAISE EXCEPTION 'STORAGE_PROVINCE_REQUIRED'; END IF;
 IF EXISTS(SELECT 1 FROM public.storage_revenue_reference other
   JOIN public.catalog_release cr USING(release_id) JOIN public.catalog_object co USING(object_id)
   JOIN public.catalog_release_business_month b USING(release_id)
   JOIN public.catalog_object own ON own.object_id=NEW.object_id
   WHERE cr.status='PUBLISHED' AND cr.release_id<>NEW.release_id AND other.country_code=p.country_code
     AND other.region_object_id=p.region_object_id AND other.project_type=p.project_type
     AND co.scope_type=own.scope_type AND co.owner_oem_id IS NOT DISTINCT FROM own.owner_oem_id
     AND b.business_month<coalesce(bm.business_end_month,'9999-12')
     AND bm.business_month<coalesce(b.business_end_month,'9999-12')) THEN RAISE EXCEPTION 'STORAGE_EFFECTIVE_CONFLICT'; END IF;
 RETURN NEW;
END;
$guard$;
ALTER FUNCTION public.storage_revenue_publish_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.storage_revenue_publish_guard() FROM PUBLIC;
CREATE TRIGGER storage_revenue_publish_guard BEFORE UPDATE ON public.catalog_release
 FOR EACH ROW EXECUTE FUNCTION public.storage_revenue_publish_guard();

CREATE FUNCTION public.storage_revenue_delete_ticketed(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $ticket$
 SELECT EXISTS(SELECT 1 FROM public.storage_revenue_reference p
  JOIN public.catalog_release r USING(release_id) JOIN public.catalog_object o USING(object_id)
  WHERE p.release_id=target AND p.delete_transaction_id=txid_current() AND o.category_code='STORAGE_REVENUE_REFERENCE');
$ticket$;
ALTER FUNCTION public.storage_revenue_delete_ticketed(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.storage_revenue_delete_ticketed(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.storage_revenue_delete_ticketed(uuid) TO yhcpower_app,yhcpower_catalog_delete_owner;

-- Extend only the exact-delete trigger's storage branch, preserving its full current body.
DO $compat$ DECLARE definition text; original text; BEGIN
 SELECT pg_get_functiondef('public.catalog_proxy_v22_exact_delete_guard()'::regprocedure) INTO original;
 IF position('storage_revenue_delete_ticketed' IN original)>0 OR position('BEGIN' IN original)=0 THEN RAISE EXCEPTION 'STORAGE_DELETE_GUARD_DRIFT'; END IF;
 definition:=regexp_replace(original,'BEGIN',$hook$BEGIN IF TG_TABLE_NAME <> 'catalog_object' THEN IF public.storage_revenue_delete_ticketed(OLD.release_id) THEN RETURN OLD; END IF; END IF;$hook$);
 EXECUTE definition;
END $compat$;

CREATE FUNCTION public.storage_revenue_delete_preview(target uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $preview$
DECLARE snapshot jsonb; fk record; n bigint; refs jsonb:='[]'::jsonb;
BEGIN
 SELECT jsonb_build_object('release',to_jsonb(r),'payload',p.payload,'boundary',to_jsonb(b),
    'sources',(SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.source_id),'[]'::jsonb) FROM public.catalog_release_source s WHERE s.release_id=target))
 INTO snapshot FROM public.storage_revenue_reference p JOIN public.catalog_release r USING(release_id)
 JOIN public.catalog_object o USING(object_id) JOIN public.catalog_release_business_month b USING(release_id)
 WHERE p.release_id=target AND o.category_code='STORAGE_REVENUE_REFERENCE' AND r.status IN ('DRAFT','PUBLISHED');
 IF snapshot IS NULL THEN RETURN NULL; END IF;
 FOR fk IN SELECT con.conrelid::regclass AS relation,a.attname AS column_name FROM pg_constraint con
   JOIN pg_attribute a ON a.attrelid=con.conrelid AND a.attnum=con.conkey[1]
   WHERE con.contype='f' AND con.confrelid='public.catalog_release'::regclass AND cardinality(con.conkey)=1
     AND con.conrelid NOT IN ('public.storage_revenue_reference'::regclass,'public.catalog_release_source'::regclass,'public.catalog_release_business_month'::regclass)
 LOOP
  EXECUTE format('SELECT count(*) FROM %s WHERE %I=$1',fk.relation,fk.column_name) INTO n USING target;
  IF n>0 THEN refs:=refs||jsonb_build_array(jsonb_build_object('table',fk.relation::text,'count',n)); END IF;
 END LOOP;
 RETURN jsonb_build_object('fingerprint',md5(snapshot::text),'blockingReferences',refs,'targetReleaseId',target);
END;
$preview$;
ALTER FUNCTION public.storage_revenue_delete_preview(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.storage_revenue_delete_preview(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.storage_revenue_delete_preview(uuid) TO yhcpower_app,yhcpower_runtime,yhcpower_catalog_delete_owner;

CREATE FUNCTION public.storage_revenue_delete_exact(target uuid,expected text,actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $delete$
DECLARE preview jsonb;
BEGIN
 PERFORM revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE;
 PERFORM r.release_id FROM public.catalog_release r JOIN public.storage_revenue_reference p USING(release_id) WHERE r.release_id=target FOR UPDATE OF r,p;
 preview:=public.storage_revenue_delete_preview(target);
 IF preview IS NULL OR preview->>'fingerprint' IS DISTINCT FROM expected THEN RAISE EXCEPTION 'CATALOG_DELETE_SELECTION_CHANGED'; END IF;
 IF jsonb_array_length(preview->'blockingReferences')>0 THEN RAISE EXCEPTION 'CATALOG_REPLACEMENT_REFERENCED'; END IF;
 UPDATE public.storage_revenue_reference SET delete_transaction_id=txid_current() WHERE release_id=target;
 DELETE FROM public.catalog_release_source WHERE release_id=target;
 -- Owned payload and month rows cascade only after the guarded exact release delete.
 DELETE FROM public.catalog_release WHERE release_id=target;
 RETURN jsonb_build_object('status','DELETED','targetReleaseId',target,'deletedBy',actor);
END;
$delete$;
ALTER FUNCTION public.storage_revenue_delete_exact(uuid,text,uuid) OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.storage_revenue_delete_exact(uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.storage_revenue_delete_exact(uuid,text,uuid) TO yhcpower_app,yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000088_storage_revenue_reference');
COMMIT;
