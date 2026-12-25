BEGIN;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.proxy_tariff_rule p JOIN public.catalog_release r USING(release_id) WHERE r.schema_version='2.0.0' OR p.payload ? 'areaKey') THEN RAISE EXCEPTION 'PROXY_MAIN_RULE_HISTORY_REQUIRES_V2'; END IF; END $$;
ALTER TABLE public.proxy_tariff_rule DROP CONSTRAINT proxy_tariff_rule_payload_check2;
ALTER TABLE public.proxy_tariff_rule ADD CONSTRAINT proxy_tariff_rule_payload_check2 CHECK(payload-ARRAY['countryCode','regionObjectId','displayName','effectiveFromMonth','effectiveToMonthExclusive','applicability','ruleDescription','calculation']='{}'::jsonb);
CREATE OR REPLACE FUNCTION public.proxy_tariff_rule_payload_guard() RETURNS trigger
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
CREATE OR REPLACE FUNCTION public.proxy_tariff_rule_publish_guard() RETURNS trigger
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
DELETE FROM public.schema_migration WHERE version='000094_proxy_tariff_main_rules';
COMMIT;
