BEGIN;
-- "3D管理": the model library, the scenes and the settings of AI renderings are drafted, published and kept
-- like the other rules. The library itself ships with the applications; only what differs from it is published.
INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content,note)
VALUES('CN','MODELS_3D',1,$rule${
 "models": []
}$rule$::jsonb,'随系统提供');
INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content,note)
VALUES('CN','SCENES_3D',1,$rule${
 "scenes": [
  {
   "id": "commercial-lv",
   "name": "工商业光伏并网",
   "hidden": false
  },
  {
   "id": "pv-assets",
   "name": "光伏资产导览",
   "hidden": false
  },
  {
   "id": "pv-grid-guide",
   "name": "中国光伏并网接入导读",
   "hidden": false
  },
  {
   "id": "storage-ci-cabinet",
   "name": "工商业储能接入",
   "hidden": false
  },
  {
   "id": "ci-cabinet-interior",
   "name": "一体储能柜内部",
   "hidden": false
  },
  {
   "id": "storage-flow",
   "name": "储能层级与系统",
   "hidden": false
  },
  {
   "id": "charge-depot",
   "name": "工商业充电场站",
   "hidden": false
  },
  {
   "id": "ev-vehicle-dc",
   "name": "直流充电与车辆接口",
   "hidden": false
  },
  {
   "id": "wind-farm",
   "name": "风电场集电与升压送出",
   "hidden": false
  },
  {
   "id": "wind-exterior",
   "name": "风机结构",
   "hidden": false
  },
  {
   "id": "microgrid-grid-pv-storage-ev",
   "name": "并网微电网 · 光储充",
   "hidden": false
  },
  {
   "id": "microgrid-grid-wind-pv-storage",
   "name": "并网微电网 · 风光储",
   "hidden": false
  },
  {
   "id": "microgrid-grid-wind-pv-storage-ev",
   "name": "并网微电网 · 风光储充",
   "hidden": false
  },
  {
   "id": "typical-roof",
   "name": "工商业屋顶光伏",
   "hidden": false
  },
  {
   "id": "typical-field",
   "name": "地面光伏电站",
   "hidden": false
  },
  {
   "id": "typical-charge",
   "name": "光储充电站",
   "hidden": false
  }
 ]
}$rule$::jsonb,'随系统提供');
INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content,note)
VALUES('CN','VISUAL_3D',1,$rule${
 "generate": true,
 "hour": 10,
 "surroundings": "NONE",
 "extra": ""
}$rule$::jsonb,'随系统提供');
INSERT INTO public.calculation_rule_state(country_code,rule_key,revision,published_revision)
VALUES('CN','MODELS_3D',1,1),('CN','SCENES_3D',1,1),('CN','VISUAL_3D',1,1);

-- Models and pictures that were uploaded in the admin. A file never changes: its name is taken from its content.
CREATE TABLE public.model3d_file (
 file_id text PRIMARY KEY CHECK(file_id ~ '^[0-9a-f]{32}$'),
 data bytea NOT NULL CHECK(length(data) BETWEEN 1 AND 6291456),
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT now()
);
-- Both kinds of file are packed already; trying again costs time and saves nothing.
ALTER TABLE public.model3d_file ALTER COLUMN data SET STORAGE EXTERNAL;

-- Each user's own product models.
CREATE TABLE public.user_model3d (
 owner_user_id uuid NOT NULL REFERENCES public.product_user_account(user_id) ON DELETE CASCADE,
 model_id uuid NOT NULL,
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
 product_ids text[] NOT NULL DEFAULT '{}' CHECK(cardinality(product_ids)<=50),
 file_id text NOT NULL CHECK(file_id ~ '^[0-9a-f]{32}$'),
 data bytea NOT NULL CHECK(length(data) BETWEEN 1 AND 6291456),
 thumb bytea NOT NULL CHECK(length(thumb) BETWEEN 1 AND 122880),
 size_m double precision[] NOT NULL CHECK(cardinality(size_m)=3),
 floor_m double precision NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_user_id,model_id)
);
ALTER TABLE public.user_model3d ALTER COLUMN data SET STORAGE EXTERNAL;
CREATE FUNCTION public.user_model3d_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE kept bigint; used bigint;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('user-model3d:' || NEW.owner_user_id::text,0));
 SELECT count(*),coalesce(sum(length(data)),0) INTO kept,used FROM public.user_model3d
 WHERE owner_user_id=NEW.owner_user_id AND model_id<>NEW.model_id;
 IF kept>=100 OR used+length(NEW.data)>104857600 THEN RAISE EXCEPTION 'MODEL_3D_LIMIT_REACHED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER user_model3d_limit BEFORE INSERT OR UPDATE OF data ON public.user_model3d
FOR EACH ROW EXECUTE FUNCTION public.user_model3d_limit();
ALTER TABLE public.model3d_file OWNER TO yhcpower_app;
ALTER TABLE public.user_model3d OWNER TO yhcpower_app;
ALTER FUNCTION public.user_model3d_limit() OWNER TO yhcpower_app;
REVOKE ALL ON public.model3d_file,public.user_model3d FROM PUBLIC;
REVOKE ALL ON FUNCTION public.user_model3d_limit() FROM PUBLIC;
GRANT SELECT,INSERT ON public.model3d_file TO yhcpower_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.user_model3d TO yhcpower_runtime;

CREATE OR REPLACE FUNCTION public.publication_touch_calculation_rule() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE changed text := CASE TG_OP WHEN 'DELETE' THEN OLD.rule_key ELSE NEW.rule_key END;
BEGIN
 PERFORM public.publication_touch(ARRAY[CASE WHEN changed='ACCOUNT_ACCESS' THEN 'ACCOUNT_ACCESS' WHEN changed IN ('MODELS_3D','SCENES_3D','VISUAL_3D') THEN 'MODELS_3D' ELSE 'CALCULATION_RULE' END]);
 RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION public.admin_waiting_drafts()
RETURNS TABLE(page text, waiting bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT * FROM (
 SELECT CASE rule_key WHEN 'GRID_CAPACITY' THEN 'rule-capacity' WHEN 'REGION_DATA' THEN 'region-rule' WHEN 'ACCOUNT_ACCESS' THEN 'account-access'
  WHEN 'MODELS_3D' THEN 'models-3d' WHEN 'SCENES_3D' THEN 'scenes-3d' WHEN 'VISUAL_3D' THEN 'visual-3d' ELSE 'rule-measures' END AS page,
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
 UNION ALL SELECT 'CALCULATION_RULE',count(DISTINCT (country_code,rule_key)),max(published_at) FROM public.calculation_rule_release WHERE rule_key NOT IN ('ACCOUNT_ACCESS','MODELS_3D','SCENES_3D','VISUAL_3D')
 UNION ALL SELECT 'ACCOUNT_ACCESS',count(DISTINCT country_code),max(published_at) FROM public.calculation_rule_release WHERE rule_key='ACCOUNT_ACCESS' HAVING count(*)>0
 UNION ALL SELECT 'MODELS_3D',count(DISTINCT rule_key),max(published_at) FROM public.calculation_rule_release WHERE rule_key IN ('MODELS_3D','SCENES_3D','VISUAL_3D') HAVING count(*)>0
 UNION ALL SELECT 'PROPOSAL_CATALOG',count(DISTINCT (country_code,kind,entry_id)),max(published_at) FROM public.proposal_catalog_release
 UNION ALL SELECT 'LOAD_POLICY',count(*),max(updated_at) FROM public.load_policy_state WHERE published_payload IS NOT NULL
 UNION ALL SELECT 'STORAGE_THRESHOLD',count(*),max(updated_at) FROM public.storage_threshold_settings
 UNION ALL SELECT 'SIMULATION_PREVIEW_DEFAULTS',count(*),max(updated_at) FROM public.simulation_preview_defaults
$$;
INSERT INTO public.schema_migration(version) VALUES('000152_models_3d');
COMMIT;
