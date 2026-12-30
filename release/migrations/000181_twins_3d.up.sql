BEGIN;
-- Digital twins: the examples of the platform are drafted and published like the other rules, and every user keeps the
-- twins of their own projects.
INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content,note)
VALUES('CN','TWINS_3D',1,$rule${
 "twins": [
  {
   "id": "example-factory",
   "name": "光储充工厂",
   "site": "factory",
   "hidden": false,
   "projects": [
    "sample:plant-90a65aad47324fb9aa150d4938e1b529",
    "sample:plant-27b528982bae4815b4c9c4fc05f50469",
    "sample:plant-c5b87ce1a9604e0f8d3a6b7214f0e001"
   ]
  },
  {
   "id": "example-park",
   "name": "制造业园区",
   "site": "park",
   "hidden": false,
   "projects": [
    "samples"
   ]
  }
 ]
}$rule$::jsonb,'随系统提供');
INSERT INTO public.calculation_rule_state(country_code,rule_key,revision,published_revision) VALUES('CN','TWINS_3D',1,1);

CREATE TABLE public.user_twin3d (
 owner_user_id uuid NOT NULL REFERENCES public.product_user_account(user_id) ON DELETE CASCADE,
 twin_id uuid NOT NULL,
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
 site text NOT NULL CHECK(site ~ '^[a-z]{1,20}$'),
 project_ids text[] NOT NULL DEFAULT '{}' CHECK(cardinality(project_ids)<=50),
 units jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(units)='object' AND length(units::text)<=65536),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_user_id,twin_id)
);
CREATE FUNCTION public.user_twin3d_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('user-twin3d:' || NEW.owner_user_id::text,0));
 IF (SELECT count(*) FROM public.user_twin3d WHERE owner_user_id=NEW.owner_user_id AND twin_id<>NEW.twin_id)>=100
 THEN RAISE EXCEPTION 'TWIN_3D_LIMIT_REACHED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER user_twin3d_limit BEFORE INSERT ON public.user_twin3d FOR EACH ROW EXECUTE FUNCTION public.user_twin3d_limit();
ALTER TABLE public.user_twin3d OWNER TO yhcpower_app;
ALTER FUNCTION public.user_twin3d_limit() OWNER TO yhcpower_app;
REVOKE ALL ON public.user_twin3d FROM PUBLIC;
REVOKE ALL ON FUNCTION public.user_twin3d_limit() FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.user_twin3d TO yhcpower_runtime;
-- For the admin page: which twins users made. The runtime role does not read the accounts themselves.
CREATE FUNCTION public.user_twin3d_overview() RETURNS TABLE(name text, site text, user_name text, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT t.name,t.site,u.display_name::text,t.updated_at FROM public.user_twin3d t
 JOIN public.product_user_account u ON u.user_id=t.owner_user_id ORDER BY t.updated_at DESC LIMIT 200
$$;
ALTER FUNCTION public.user_twin3d_overview() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.user_twin3d_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_twin3d_overview() TO yhcpower_runtime;
CREATE OR REPLACE FUNCTION public.publication_touch_calculation_rule() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE changed text := CASE TG_OP WHEN 'DELETE' THEN OLD.rule_key ELSE NEW.rule_key END;
BEGIN
 PERFORM public.publication_touch(ARRAY[CASE WHEN changed='ACCOUNT_ACCESS' THEN 'ACCOUNT_ACCESS' WHEN changed IN ('MODELS_3D','SCENES_3D','VISUAL_3D','TWINS_3D') THEN 'MODELS_3D' WHEN changed='DEVICE_TEMPLATES' THEN 'DEVICE_TEMPLATES' ELSE 'CALCULATION_RULE' END]);
 RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION public.admin_waiting_drafts()
RETURNS TABLE(page text, waiting bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT * FROM (
 SELECT CASE rule_key WHEN 'GRID_CAPACITY' THEN 'rule-capacity' WHEN 'REGION_DATA' THEN 'region-rule' WHEN 'ACCOUNT_ACCESS' THEN 'account-access'
  WHEN 'MODELS_3D' THEN 'models-3d' WHEN 'SCENES_3D' THEN 'scenes-3d' WHEN 'VISUAL_3D' THEN 'visual-3d' WHEN 'TWINS_3D' THEN 'twins-3d' WHEN 'DEVICE_TEMPLATES' THEN 'device-templates' ELSE 'rule-measures' END AS page,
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
 UNION ALL SELECT 'CALCULATION_RULE',count(DISTINCT (country_code,rule_key)),max(published_at) FROM public.calculation_rule_release WHERE rule_key NOT IN ('ACCOUNT_ACCESS','MODELS_3D','SCENES_3D','VISUAL_3D','TWINS_3D','DEVICE_TEMPLATES')
 UNION ALL SELECT 'ACCOUNT_ACCESS',count(DISTINCT country_code),max(published_at) FROM public.calculation_rule_release WHERE rule_key='ACCOUNT_ACCESS' HAVING count(*)>0
 UNION ALL SELECT 'MODELS_3D',count(DISTINCT rule_key),max(published_at) FROM public.calculation_rule_release WHERE rule_key IN ('MODELS_3D','SCENES_3D','VISUAL_3D','TWINS_3D') HAVING count(*)>0
 UNION ALL SELECT 'DEVICE_TEMPLATES',count(DISTINCT rule_key),max(published_at) FROM public.calculation_rule_release WHERE rule_key='DEVICE_TEMPLATES' HAVING count(*)>0
 UNION ALL SELECT 'PROPOSAL_CATALOG',count(DISTINCT (country_code,kind,entry_id)),max(published_at) FROM public.proposal_catalog_release
 UNION ALL SELECT 'LOAD_POLICY',count(*),max(updated_at) FROM public.load_policy_state WHERE published_payload IS NOT NULL
 UNION ALL SELECT 'STORAGE_THRESHOLD',count(*),max(updated_at) FROM public.storage_threshold_settings
 UNION ALL SELECT 'SIMULATION_PREVIEW_DEFAULTS',count(*),max(updated_at) FROM public.simulation_preview_defaults
$$;
INSERT INTO public.schema_migration(version) VALUES('000181_twins_3d');
COMMIT;
