BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.calculation_rule_state WHERE rule_key='ACCOUNT_ACCESS' AND (draft IS NOT NULL OR published_revision>1)) THEN
  RAISE EXCEPTION 'Refusing to remove a maintained access rule';
 END IF;
 IF EXISTS(SELECT 1 FROM public.cloud_temporary_version WHERE status='KEPT' OR expires_at<>created_at+interval '360 hours') THEN
  RAISE EXCEPTION 'Refusing to shorten how long projects are kept';
 END IF;
END $$;
DROP TRIGGER cloud_project_keep ON public.product_oem_entitlement;
DROP TRIGGER cloud_project_keep ON public.calculation_rule_state;
CREATE OR REPLACE FUNCTION public.cloud_project_upload_state(owner_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH visible AS (
  SELECT p.* FROM public.cloud_project p
  JOIN LATERAL(SELECT v.cloud_project_version_id FROM public.cloud_project_version v WHERE v.cloud_project_id=p.cloud_project_id ORDER BY v.version DESC LIMIT 1) latest ON true
  LEFT JOIN public.cloud_temporary_version t ON t.version_id=latest.cloud_project_version_id
  WHERE p.owner_user_id=owner_id AND (t.version_id IS NULL OR t.status='ACTIVE' AND t.expires_at>now())
 ) SELECT jsonb_build_object(
  'limit',coalesce((SELECT project_limit FROM public.cloud_project_quota WHERE owner_user_id=owner_id),
    CASE WHEN EXISTS(SELECT 1 FROM public.product_oem_active_entitlement WHERE administrator_id=owner_id) THEN 100 ELSE 10 END),
  'used',count(*),'uploadedProjectIds',coalesce(jsonb_agg(local_project_id ORDER BY local_project_id),'[]'::jsonb),
  'webProjectIds',coalesce(jsonb_agg(local_project_id ORDER BY local_project_id) FILTER(WHERE source='H5'),'[]'::jsonb)
 ) FROM visible
$$;
CREATE OR REPLACE FUNCTION public.cloud_project_upload_package(owner_id uuid,local_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('sha256',latest.package_sha256,'bytes',latest.package_bytes)
 FROM public.cloud_project p
 JOIN LATERAL(SELECT v.* FROM public.cloud_project_version v WHERE v.cloud_project_id=p.cloud_project_id ORDER BY v.version DESC LIMIT 1) latest ON true
 LEFT JOIN public.cloud_temporary_version t ON t.version_id=latest.cloud_project_version_id
 WHERE p.owner_user_id=owner_id AND p.local_project_id=local_id
 AND (t.version_id IS NULL OR t.status='ACTIVE' AND t.expires_at>now())
$$;
CREATE OR REPLACE FUNCTION public.cloud_project_register_temporary_upload(owner_id uuid, local_id uuid, digest text, bytes bigint, base_digest text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE previous_digest text; result jsonb; saved record;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('cloud-project:' || owner_id::text,0));
 SELECT v.package_sha256 INTO previous_digest FROM public.cloud_project p JOIN public.cloud_project_version v USING(cloud_project_id)
 WHERE p.owner_user_id=owner_id AND p.local_project_id=local_id ORDER BY v.version DESC LIMIT 1;
 result:=public.cloud_project_register_upload(owner_id,local_id,digest,bytes,'H5',base_digest);
 -- Identical retries and old packages can never acquire a fresh fifteen-day clock.
 IF previous_digest IS NOT DISTINCT FROM digest THEN RETURN result; END IF;
 SELECT v.cloud_project_version_id,v.saved_at INTO STRICT saved FROM public.cloud_project p JOIN public.cloud_project_version v USING(cloud_project_id)
 WHERE p.owner_user_id=owner_id AND p.local_project_id=local_id AND v.package_sha256=digest ORDER BY v.version DESC LIMIT 1;
 INSERT INTO public.cloud_temporary_version(version_id,owner_user_id,local_project_id,package_sha256,created_at,expires_at)
 VALUES(saved.cloud_project_version_id,owner_id,local_id,digest,saved.saved_at,saved.saved_at+interval '360 hours');
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.cloud_project_temporary_heads(owner_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.expires_at,t.version_id),'[]'::jsonb)
 FROM public.cloud_project p
 JOIN LATERAL(SELECT v.cloud_project_version_id FROM public.cloud_project_version v WHERE v.cloud_project_id=p.cloud_project_id ORDER BY v.version DESC LIMIT 1) latest ON true
 JOIN public.cloud_temporary_version t ON t.version_id=latest.cloud_project_version_id
 WHERE p.owner_user_id=owner_id AND t.owner_user_id=owner_id AND t.status='ACTIVE' AND t.expires_at>now()
$$;
CREATE OR REPLACE FUNCTION public.admin_waiting_drafts()
RETURNS TABLE(page text, waiting bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT * FROM (
 SELECT CASE rule_key WHEN 'GRID_CAPACITY' THEN 'rule-capacity' WHEN 'REGION_DATA' THEN 'region-rule' ELSE 'rule-measures' END AS page,
  count(*) AS waiting FROM public.calculation_rule_state WHERE draft IS NOT NULL GROUP BY 1
 UNION ALL SELECT 'load',count(*) FROM public.load_policy_state WHERE draft_payload IS NOT NULL
 UNION ALL SELECT 'products',count(*) FROM public.product_catalog_state WHERE draft_record->>'status'='DRAFT'
 UNION ALL SELECT 'scenes',count(*) FROM public.product_scene_state WHERE draft_record->>'status'='DRAFT'
 UNION ALL SELECT CASE o.category_code WHEN 'PV_FORMAL_DEFAULTS' THEN 'params-pv' WHEN 'CABLE_LOSS_PROFILE' THEN 'params-cable'
   ELSE 'params-coupled' END,count(*) FROM public.simulation_preset_key k JOIN public.catalog_object o USING(object_id)
   WHERE k.draft_release_id IS NOT NULL AND k.removed_at IS NULL GROUP BY 1
 UNION ALL SELECT CASE catalog_type WHEN 'tou-plans' THEN 'tou' ELSE 'proxy-tariffs' END,count(*)
   FROM public.catalog_maintenance_draft_group GROUP BY 1
 UNION ALL SELECT CASE kind WHEN 'TEMPLATE' THEN 'proposal-templates' ELSE 'companies' END,count(*)
  FROM public.proposal_catalog_entry WHERE lifecycle='DRAFT' AND deleted_at IS NULL AND catalog_scope='PLATFORM' GROUP BY 1
 ) counted(page,waiting) WHERE waiting>0
$$;
CREATE OR REPLACE FUNCTION public.publication_status()
RETURNS TABLE(kind text, published bigint, last_published timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT o.category_code,count(*) FILTER (WHERE r.status='PUBLISHED'),max(r.published_at)
 FROM public.catalog_release r JOIN public.catalog_object o USING(object_id) WHERE r.status<>'DRAFT' GROUP BY 1
 UNION ALL SELECT 'PRODUCT',count(*),max(updated_at) FROM public.product_catalog_state WHERE current_record IS NOT NULL
 UNION ALL SELECT 'PRODUCT_SCENE',(SELECT count(*) FROM public.product_scene_state WHERE current_record IS NOT NULL)
  +(SELECT count(*) FROM public.product_scene_configuration_state WHERE current_record IS NOT NULL),NULL
 UNION ALL SELECT 'SCENE_METHOD',count(*),max(updated_at) FROM public.scene_method_state WHERE current_record IS NOT NULL
 UNION ALL SELECT 'WIND_PARAMETER',count(*),max(updated_at) FROM public.wind_parameter_state WHERE published_revision IS NOT NULL
 UNION ALL SELECT 'WEATHER_RESOURCE',count(*),max(updated_at) FROM public.weather_resource_current
 UNION ALL SELECT 'KNOWLEDGE',(SELECT count(*) FROM public.platform_knowledge_article WHERE active_version IS NOT NULL),
  (SELECT max(published_at) FROM public.platform_knowledge_version)
 UNION ALL SELECT 'CALCULATION_RULE',count(DISTINCT (country_code,rule_key)),max(published_at) FROM public.calculation_rule_release
 UNION ALL SELECT 'PROPOSAL_CATALOG',count(DISTINCT (country_code,kind,entry_id)),max(published_at) FROM public.proposal_catalog_release
 UNION ALL SELECT 'LOAD_POLICY',count(*),max(updated_at) FROM public.load_policy_state WHERE published_payload IS NOT NULL
 UNION ALL SELECT 'STORAGE_THRESHOLD',count(*),max(updated_at) FROM public.storage_threshold_settings
 UNION ALL SELECT 'SIMULATION_PREVIEW_DEFAULTS',count(*),max(updated_at) FROM public.simulation_preview_defaults
$$;
DROP TRIGGER publication_clock_rule ON public.calculation_rule_release;
CREATE TRIGGER publication_clock_rule AFTER INSERT OR UPDATE OR DELETE ON public.calculation_rule_release
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('CALCULATION_RULE');
DROP FUNCTION public.publication_touch_calculation_rule(),public.cloud_project_keep(),public.cloud_project_usage(text,integer,integer),
 public.cloud_project_set_limit(uuid,integer),public.cloud_project_save(uuid,uuid,text,bigint,text,text);
DROP VIEW public.cloud_project_current;
DROP FUNCTION public.cloud_project_terms(uuid);
ALTER TABLE public.cloud_temporary_version DROP CONSTRAINT cloud_temporary_version_period;
ALTER TABLE public.cloud_temporary_version ADD CONSTRAINT cloud_temporary_version_check CHECK(expires_at=created_at+interval '360 hours');
ALTER TABLE public.cloud_temporary_version DROP CONSTRAINT cloud_temporary_version_status_check;
ALTER TABLE public.cloud_temporary_version ADD CONSTRAINT cloud_temporary_version_status_check CHECK(status IN ('ACTIVE','ACKED','EXPIRED'));
DELETE FROM public.calculation_rule_state WHERE rule_key='ACCOUNT_ACCESS';
DELETE FROM public.calculation_rule_release WHERE rule_key='ACCOUNT_ACCESS';
DELETE FROM public.publication_clock WHERE kind='ACCOUNT_ACCESS';
DELETE FROM public.schema_migration WHERE version='000147_account_access';
COMMIT;
