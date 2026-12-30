BEGIN;
CREATE OR REPLACE FUNCTION public.publication_touch_calculation_rule() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE changed text := CASE TG_OP WHEN 'DELETE' THEN OLD.rule_key ELSE NEW.rule_key END;
BEGIN
 PERFORM public.publication_touch(ARRAY[CASE WHEN changed='ACCOUNT_ACCESS' THEN 'ACCOUNT_ACCESS' WHEN changed IN ('MODELS_3D','SCENES_3D','VISUAL_3D') THEN 'MODELS_3D' WHEN changed='DEVICE_TEMPLATES' THEN 'DEVICE_TEMPLATES' ELSE 'CALCULATION_RULE' END]);
 RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION public.admin_waiting_drafts()
RETURNS TABLE(page text, waiting bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT * FROM (
 SELECT CASE rule_key WHEN 'GRID_CAPACITY' THEN 'rule-capacity' WHEN 'REGION_DATA' THEN 'region-rule' WHEN 'ACCOUNT_ACCESS' THEN 'account-access'
  WHEN 'MODELS_3D' THEN 'models-3d' WHEN 'SCENES_3D' THEN 'scenes-3d' WHEN 'VISUAL_3D' THEN 'visual-3d' WHEN 'DEVICE_TEMPLATES' THEN 'device-templates' ELSE 'rule-measures' END AS page,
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
 UNION ALL SELECT 'CALCULATION_RULE',count(DISTINCT (country_code,rule_key)),max(published_at) FROM public.calculation_rule_release WHERE rule_key NOT IN ('ACCOUNT_ACCESS','MODELS_3D','SCENES_3D','VISUAL_3D','DEVICE_TEMPLATES')
 UNION ALL SELECT 'ACCOUNT_ACCESS',count(DISTINCT country_code),max(published_at) FROM public.calculation_rule_release WHERE rule_key='ACCOUNT_ACCESS' HAVING count(*)>0
 UNION ALL SELECT 'MODELS_3D',count(DISTINCT rule_key),max(published_at) FROM public.calculation_rule_release WHERE rule_key IN ('MODELS_3D','SCENES_3D','VISUAL_3D') HAVING count(*)>0
 UNION ALL SELECT 'DEVICE_TEMPLATES',count(DISTINCT rule_key),max(published_at) FROM public.calculation_rule_release WHERE rule_key='DEVICE_TEMPLATES' HAVING count(*)>0
 UNION ALL SELECT 'PROPOSAL_CATALOG',count(DISTINCT (country_code,kind,entry_id)),max(published_at) FROM public.proposal_catalog_release
 UNION ALL SELECT 'LOAD_POLICY',count(*),max(updated_at) FROM public.load_policy_state WHERE published_payload IS NOT NULL
 UNION ALL SELECT 'STORAGE_THRESHOLD',count(*),max(updated_at) FROM public.storage_threshold_settings
 UNION ALL SELECT 'SIMULATION_PREVIEW_DEFAULTS',count(*),max(updated_at) FROM public.simulation_preview_defaults
$$;
DROP FUNCTION public.user_twin3d_overview();
DROP TABLE public.user_twin3d;
DROP FUNCTION public.user_twin3d_limit();
DELETE FROM public.calculation_rule_state WHERE rule_key='TWINS_3D';
DELETE FROM public.calculation_rule_release WHERE rule_key='TWINS_3D';
DELETE FROM public.schema_migration WHERE version='000181_twins_3d';
COMMIT;
