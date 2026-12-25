BEGIN;
-- The existing catalog object/release/source lifecycle owns these payloads.
CREATE TABLE public.proxy_tariff_rule (
 release_id uuid PRIMARY KEY REFERENCES public.catalog_release(release_id),
 payload jsonb NOT NULL,
 archived_at timestamptz NULL,
 archived_by uuid NULL,
 CHECK((archived_at IS NULL)=(archived_by IS NULL)),
 country_code text GENERATED ALWAYS AS (payload->>'countryCode') STORED NOT NULL,
 region_object_id uuid GENERATED ALWAYS AS ((payload->>'regionObjectId')::uuid) STORED NOT NULL,
 CHECK(jsonb_typeof(payload)='object'),
 CHECK(payload ?& ARRAY['countryCode','regionObjectId','displayName','effectiveFromMonth','effectiveToMonthExclusive','applicability','ruleDescription','calculation']),
 CHECK(payload-ARRAY['countryCode','regionObjectId','displayName','effectiveFromMonth','effectiveToMonthExclusive','applicability','ruleDescription','calculation']='{}'::jsonb),
 CHECK(country_code ~ '^[A-Z]{2}$'),
 CHECK(length(btrim(payload->>'displayName')) BETWEEN 1 AND 2000),
 CHECK(payload->>'effectiveFromMonth' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 CHECK(payload->>'effectiveToMonthExclusive' IS NULL OR payload->>'effectiveToMonthExclusive'>payload->>'effectiveFromMonth'),
 CHECK(jsonb_typeof(payload->'calculation')='object'),
 CHECK(jsonb_typeof(payload->'calculation'->'componentParticipation')='object')
);
ALTER TABLE public.proxy_tariff_rule OWNER TO yhcpower_app;
CREATE INDEX proxy_tariff_rule_region_idx ON public.proxy_tariff_rule(country_code,region_object_id);
REVOKE ALL ON public.proxy_tariff_rule FROM PUBLIC,yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.proxy_tariff_rule TO yhcpower_runtime;
CREATE FUNCTION public.proxy_tariff_rule_payload_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $body$
DECLARE r record;
BEGIN
 SELECT cr.status,cr.schema_version,co.category_code INTO r FROM public.catalog_release cr JOIN public.catalog_object co USING(object_id)
 WHERE cr.release_id=CASE WHEN TG_OP='DELETE' THEN OLD.release_id ELSE NEW.release_id END FOR UPDATE OF cr;
 IF TG_OP='UPDATE' AND NEW.release_id=OLD.release_id AND NEW.payload=OLD.payload THEN
   IF OLD.archived_at IS NOT NULL AND (NEW.archived_at IS DISTINCT FROM OLD.archived_at OR NEW.archived_by IS DISTINCT FROM OLD.archived_by) THEN RAISE EXCEPTION 'PROXY_RULE_ARCHIVE_IMMUTABLE'; END IF;
   RETURN NEW;
 END IF;
 IF TG_OP<>'DELETE' AND EXISTS(SELECT 1 FROM public.catalog_release target JOIN public.catalog_release sibling ON sibling.object_id=target.object_id JOIN public.proxy_tariff_rule p ON p.release_id=sibling.release_id WHERE target.release_id=NEW.release_id AND p.archived_at IS NOT NULL) THEN RAISE EXCEPTION 'PROXY_RULE_ARCHIVED'; END IF;
 IF r.status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'PROXY_RULE_PUBLISHED_IMMUTABLE'; END IF;
 IF r.category_code<>'PROXY_TARIFF_RULE' OR r.schema_version<>'1.0.0' THEN RAISE EXCEPTION 'PROXY_RULE_IDENTITY_INVALID'; END IF;
 IF TG_OP='UPDATE' AND NEW.release_id<>OLD.release_id THEN RAISE EXCEPTION 'PROXY_RULE_IDENTITY_IMMUTABLE'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;$body$;
ALTER FUNCTION public.proxy_tariff_rule_payload_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.proxy_tariff_rule_payload_guard() FROM PUBLIC;
CREATE TRIGGER proxy_tariff_rule_payload_guard BEFORE INSERT OR UPDATE OR DELETE ON public.proxy_tariff_rule FOR EACH ROW EXECUTE FUNCTION public.proxy_tariff_rule_payload_guard();
CREATE FUNCTION public.proxy_tariff_rule_publish_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $body$
DECLARE p public.proxy_tariff_rule%ROWTYPE;
BEGIN
 IF NEW.status<>'PUBLISHED' OR OLD.status<>'DRAFT' OR NOT EXISTS(SELECT 1 FROM public.catalog_object WHERE object_id=NEW.object_id AND category_code='PROXY_TARIFF_RULE') THEN RETURN NEW; END IF;
 SELECT * INTO p FROM public.proxy_tariff_rule WHERE release_id=NEW.release_id;
 IF p.release_id IS NULL OR p.archived_at IS NOT NULL OR NEW.schema_version<>'1.0.0' OR p.payload->>'ruleDescription' IS NULL OR
    p.payload#>>'{calculation,peakUpliftRatio}' IS NULL OR p.payload#>>'{calculation,valleyReductionRatio}' IS NULL OR
    p.payload#>>'{calculation,sharpEnabled}' IS NULL OR p.payload#>>'{calculation,deepValleyEnabled}' IS NULL OR
    EXISTS(SELECT 1 FROM unnest(ARRAY['transmissionDistribution','lineLoss','systemOperation','governmentFund','otherFees']) k WHERE p.payload->'calculation'->'componentParticipation'->>k IS NULL) OR
    (p.payload#>>'{calculation,sharpEnabled}'='true' AND (p.payload#>>'{calculation,sharpUpliftRatio}' IS NULL OR p.payload#>>'{calculation,sharpBase}' IS NULL)) OR
    (p.payload#>>'{calculation,deepValleyEnabled}'='true' AND (p.payload#>>'{calculation,deepValleyReductionRatio}' IS NULL OR p.payload#>>'{calculation,deepValleyBase}' IS NULL)) THEN RAISE EXCEPTION 'PROXY_RULE_INCOMPLETE'; END IF;
 IF public.catalog_country_code_for_region(p.region_object_id) IS DISTINCT FROM p.country_code OR NOT EXISTS(
 SELECT 1 FROM public.admin_region a JOIN public.catalog_release r USING(release_id) WHERE r.object_id=p.region_object_id AND r.status='PUBLISHED' AND a.region_level='PROVINCE' AND a.active) THEN RAISE EXCEPTION 'PROXY_RULE_PROVINCE_REQUIRED'; END IF;
 RETURN NEW;
END;$body$;
ALTER FUNCTION public.proxy_tariff_rule_publish_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.proxy_tariff_rule_publish_guard() FROM PUBLIC;
CREATE TRIGGER proxy_tariff_rule_publish_guard BEFORE UPDATE OF status ON public.catalog_release FOR EACH ROW EXECUTE FUNCTION public.proxy_tariff_rule_publish_guard();
INSERT INTO public.schema_migration(version) VALUES('000093_proxy_tariff_rules');
COMMIT;
