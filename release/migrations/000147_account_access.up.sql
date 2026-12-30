BEGIN;
-- One published rule decides who may use which module and how many cloud projects each kind of user keeps.
INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content,note)
VALUES('CN','ACCOUNT_ACCESS',1,$rule${
 "tiers": {
  "REGISTERED": {
   "projects": 10,
   "keepDays": 15
  },
  "OEM": {
   "projects": 100,
   "keepDays": null
  },
  "TEAM_OEM": {
   "projects": 100,
   "keepDays": null
  }
 },
 "rules": [
  {
   "key": "everyone",
   "name": "所有人可用",
   "levels": {
    "VISITOR": "USE",
    "REGISTERED": "USE",
    "OEM": "USE",
    "TEAM_OEM": "USE"
   }
  },
  {
   "key": "signed-in",
   "name": "登录后可用",
   "levels": {
    "VISITOR": "VIEW",
    "REGISTERED": "USE",
    "OEM": "USE",
    "TEAM_OEM": "USE"
   }
  },
  {
   "key": "oem",
   "name": "OEM 用户可用",
   "levels": {
    "VISITOR": "VIEW",
    "REGISTERED": "VIEW",
    "OEM": "USE",
    "TEAM_OEM": "USE"
   }
  },
  {
   "key": "team-oem",
   "name": "团队 OEM 用户可用",
   "levels": {
    "VISITOR": "VIEW",
    "REGISTERED": "VIEW",
    "OEM": "VIEW",
    "TEAM_OEM": "USE"
   }
  },
  {
   "key": "display",
   "name": "只展示页面",
   "levels": {
    "VISITOR": "VIEW",
    "REGISTERED": "VIEW",
    "OEM": "VIEW",
    "TEAM_OEM": "VIEW"
   }
  },
  {
   "key": "hidden",
   "name": "不显示",
   "levels": {
    "VISITOR": "HIDE",
    "REGISTERED": "HIDE",
    "OEM": "HIDE",
    "TEAM_OEM": "HIDE"
   }
  }
 ],
 "modules": {
  "ai-chat": {
   "desktop": "signed-in",
   "web": "signed-in"
  },
  "library": {
   "desktop": "everyone",
   "web": "signed-in"
  },
  "project": {
   "desktop": "everyone",
   "web": "display"
  },
  "price-library": {
   "desktop": "everyone",
   "web": "everyone"
  },
  "knowledge": {
   "desktop": "everyone",
   "web": "everyone"
  },
  "products": {
   "desktop": "everyone",
   "web": "everyone"
  },
  "climate-resource": {
   "desktop": "everyone",
   "web": "display"
  },
  "esg-basic-data": {
   "desktop": "everyone",
   "web": "display"
  },
  "iot-operations": {
   "desktop": "everyone",
   "web": "display"
  },
  "coupling-workspace": {
   "desktop": "signed-in",
   "web": "signed-in"
  },
  "pv-simulation-tool": {
   "desktop": "signed-in",
   "web": "signed-in"
  },
  "storage-simulation-tool": {
   "desktop": "signed-in",
   "web": "signed-in"
  },
  "wind-simulation-tool": {
   "desktop": "signed-in",
   "web": "signed-in"
  },
  "charging-simulation-tool": {
   "desktop": "signed-in",
   "web": "signed-in"
  },
  "diesel-simulation-tool": {
   "desktop": "signed-in",
   "web": "signed-in"
  },
  "load-configuration": {
   "desktop": "everyone",
   "web": "display"
  },
  "cable-loss": {
   "desktop": "everyone",
   "web": "display"
  },
  "finance-tool": {
   "desktop": "everyone",
   "web": "display"
  },
  "optimization-tool": {
   "desktop": "everyone",
   "web": "display"
  },
  "scene-tools": {
   "desktop": "everyone",
   "web": "display"
  },
  "rooftop-visual": {
   "desktop": "everyone",
   "web": "display"
  },
  "data-recognition": {
   "desktop": "everyone",
   "web": "display"
  },
  "ai-rules": {
   "desktop": "everyone",
   "web": "display"
  },
  "proposal-templates": {
   "desktop": "everyone",
   "web": "display"
  },
  "proposal-companies": {
   "desktop": "everyone",
   "web": "display"
  }
 }
}$rule$::jsonb,'沿用原来的做法');
INSERT INTO public.calculation_rule_state(country_code,rule_key,revision,published_revision)
VALUES('CN','ACCOUNT_ACCESS',1,1);
GRANT SELECT ON public.calculation_rule_release,public.calculation_rule_state TO yhcpower_app;

-- The number of projects and days this user has now. Several kinds of access: the best of each.
CREATE FUNCTION public.cloud_project_terms(owner_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH rule AS (
  SELECT r.content->'tiers' AS tiers FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision)
  WHERE s.country_code='CN' AND s.rule_key='ACCOUNT_ACCESS'
 ), tier AS (
  SELECT 'REGISTERED' AS name UNION
  SELECT CASE edition WHEN 'TEAM' THEN 'TEAM_OEM' ELSE 'OEM' END FROM public.product_oem_active_entitlement WHERE administrator_id=owner_id
 ), terms AS (
  SELECT tier.name,coalesce((rule.tiers->tier.name->>'projects')::integer,CASE tier.name WHEN 'REGISTERED' THEN 10 ELSE 100 END) AS projects,
   CASE WHEN rule.tiers IS NULL THEN CASE tier.name WHEN 'REGISTERED' THEN 15 END ELSE (rule.tiers->tier.name->>'keepDays')::integer END AS keep_days
  FROM tier LEFT JOIN rule ON true
 ) SELECT jsonb_build_object(
  'tier',(SELECT name FROM terms ORDER BY CASE name WHEN 'TEAM_OEM' THEN 0 WHEN 'OEM' THEN 1 ELSE 2 END LIMIT 1),
  'limit',coalesce((SELECT project_limit FROM public.cloud_project_quota WHERE owner_user_id=owner_id),(SELECT max(projects) FROM terms)),
  'keepDays',(SELECT CASE WHEN bool_or(keep_days IS NULL) THEN NULL ELSE max(keep_days) END FROM terms))
$$;

-- KEPT: saved for a limited time first, then kept because its owner may keep projects long term.
ALTER TABLE public.cloud_temporary_version DROP CONSTRAINT cloud_temporary_version_status_check;
ALTER TABLE public.cloud_temporary_version ADD CONSTRAINT cloud_temporary_version_status_check CHECK(status IN ('ACTIVE','ACKED','EXPIRED','KEPT'));
DO $$ DECLARE name text; BEGIN
 SELECT conname INTO STRICT name FROM pg_constraint WHERE conrelid='public.cloud_temporary_version'::regclass AND contype='c'
  AND pg_get_constraintdef(oid) LIKE '%expires_at =%';
 EXECUTE format('ALTER TABLE public.cloud_temporary_version DROP CONSTRAINT %I',name);
END $$;
ALTER TABLE public.cloud_temporary_version ADD CONSTRAINT cloud_temporary_version_period CHECK(expires_at>created_at);

-- The newest version of each project and whether its owner can still use it.
CREATE VIEW public.cloud_project_current AS
 SELECT p.cloud_project_id,p.owner_user_id,p.local_project_id,p.source,latest.package_sha256,latest.package_bytes,latest.version,latest.saved_at,
  t.status AS temporary_status,t.expires_at,
  (t.version_id IS NULL OR t.status='KEPT' OR t.status='ACTIVE' AND t.expires_at>now()) AS available
 FROM public.cloud_project p
 JOIN LATERAL(SELECT v.* FROM public.cloud_project_version v WHERE v.cloud_project_id=p.cloud_project_id ORDER BY v.version DESC LIMIT 1) latest ON true
 LEFT JOIN public.cloud_temporary_version t ON t.version_id=latest.cloud_project_version_id;

CREATE OR REPLACE FUNCTION public.cloud_project_upload_state(owner_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object(
  'limit',public.cloud_project_terms(owner_id)->'limit',
  'used',count(*),'uploadedProjectIds',coalesce(jsonb_agg(local_project_id ORDER BY local_project_id),'[]'::jsonb),
  'webProjectIds',coalesce(jsonb_agg(local_project_id ORDER BY local_project_id) FILTER(WHERE source='H5'),'[]'::jsonb)
 ) FROM public.cloud_project_current WHERE owner_user_id=owner_id AND available
$$;
CREATE OR REPLACE FUNCTION public.cloud_project_upload_package(owner_id uuid,local_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('sha256',package_sha256,'bytes',package_bytes) FROM public.cloud_project_current
 WHERE owner_user_id=owner_id AND local_project_id=local_id AND available
$$;

-- Every save goes through here once projects are kept for a limited time; the owner's terms decide, not the client.
CREATE FUNCTION public.cloud_project_save(owner_id uuid,local_id uuid,digest text,bytes bigint,entry_source text,base_digest text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE previous public.cloud_project_current; result jsonb; terms jsonb; saved record;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('cloud-project:' || owner_id::text,0));
 SELECT * INTO previous FROM public.cloud_project_current WHERE owner_user_id=owner_id AND local_project_id=local_id;
 IF FOUND AND NOT previous.available AND entry_source='DESKTOP' AND base_digest IS NULL THEN
  -- The cloud copy ended; the project on the user's computer may be uploaded again like a new one.
  result:=public.cloud_project_upload_state(owner_id);
  IF (result->>'used')::integer>=(result->>'limit')::integer THEN RAISE EXCEPTION 'CLOUD_PROJECT_QUOTA_REACHED'; END IF;
  UPDATE public.cloud_project SET source='DESKTOP' WHERE cloud_project_id=previous.cloud_project_id;
  INSERT INTO public.cloud_project_version(cloud_project_id,version,package_sha256,package_bytes)
  VALUES(previous.cloud_project_id,previous.version+1,digest,bytes);
 ELSE
  result:=public.cloud_project_register_upload(owner_id,local_id,digest,bytes,entry_source,base_digest);
  -- Identical retries and old packages can never acquire a fresh clock.
  IF previous.package_sha256 IS NOT DISTINCT FROM digest THEN RETURN result; END IF;
 END IF;
 terms:=public.cloud_project_terms(owner_id);
 -- A project that is already kept long term stays that way.
 IF terms->>'keepDays' IS NOT NULL AND (previous.cloud_project_id IS NULL OR previous.temporary_status IN ('ACTIVE','ACKED','EXPIRED')) THEN
  SELECT v.cloud_project_version_id,v.saved_at INTO STRICT saved FROM public.cloud_project p JOIN public.cloud_project_version v USING(cloud_project_id)
  WHERE p.owner_user_id=owner_id AND p.local_project_id=local_id ORDER BY v.version DESC LIMIT 1;
  INSERT INTO public.cloud_temporary_version(version_id,owner_user_id,local_project_id,package_sha256,created_at,expires_at)
  VALUES(saved.cloud_project_version_id,owner_id,local_id,digest,saved.saved_at,saved.saved_at+make_interval(days=>(terms->>'keepDays')::integer));
 END IF;
 RETURN CASE WHEN base_digest IS NULL THEN public.cloud_project_upload_state(owner_id) ELSE result END;
END $$;
-- Same name and arguments as before, so a server that has not been replaced yet keeps working.
CREATE OR REPLACE FUNCTION public.cloud_project_register_temporary_upload(owner_id uuid,local_id uuid,digest text,bytes bigint,base_digest text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.cloud_project_save(owner_id,local_id,digest,bytes,'H5',base_digest)
$$;
CREATE OR REPLACE FUNCTION public.cloud_project_temporary_heads(owner_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(t)||jsonb_build_object('source',p.source) ORDER BY t.expires_at,t.version_id),'[]'::jsonb)
 FROM public.cloud_project p
 JOIN LATERAL(SELECT v.cloud_project_version_id FROM public.cloud_project_version v WHERE v.cloud_project_id=p.cloud_project_id ORDER BY v.version DESC LIMIT 1) latest ON true
 JOIN public.cloud_temporary_version t ON t.version_id=latest.cloud_project_version_id
 WHERE p.owner_user_id=owner_id AND t.owner_user_id=owner_id AND t.status='ACTIVE' AND t.expires_at>now()
$$;

-- Someone who opens OEM, or whose kind of user becomes long term in a new rule, keeps what is still in the cloud.
CREATE FUNCTION public.cloud_project_keep() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='product_oem_entitlement' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('cloud-project:' || NEW.administrator_id::text,0));
  UPDATE public.cloud_temporary_version SET status='KEPT' WHERE owner_user_id=NEW.administrator_id AND status='ACTIVE' AND expires_at>now()
   AND public.cloud_project_terms(NEW.administrator_id)->>'keepDays' IS NULL;
 ELSE
  UPDATE public.cloud_temporary_version t SET status='KEPT' FROM (
   SELECT owner_user_id FROM public.cloud_temporary_version WHERE status='ACTIVE' AND expires_at>now() GROUP BY owner_user_id
   HAVING public.cloud_project_terms(owner_user_id)->>'keepDays' IS NULL
  ) kept WHERE t.owner_user_id=kept.owner_user_id AND t.status='ACTIVE' AND t.expires_at>now();
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER cloud_project_keep AFTER INSERT OR UPDATE ON public.product_oem_entitlement
FOR EACH ROW EXECUTE FUNCTION public.cloud_project_keep();
CREATE TRIGGER cloud_project_keep AFTER UPDATE OF published_revision ON public.calculation_rule_state
FOR EACH ROW WHEN (NEW.rule_key='ACCOUNT_ACCESS' AND NEW.published_revision IS DISTINCT FROM OLD.published_revision)
EXECUTE FUNCTION public.cloud_project_keep();

-- For the admin page: what each user keeps, and a limit of their own instead of the general one.
CREATE FUNCTION public.cloud_project_usage(search text,page_size integer,skipped integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH used AS (
  SELECT owner_user_id,count(*) AS used,count(*) FILTER(WHERE temporary_status='ACTIVE') AS temporary,
   count(*) FILTER(WHERE temporary_status='ACTIVE' AND expires_at<=now()+interval '3 days') AS ending
  FROM public.cloud_project_current WHERE available GROUP BY 1
 ), found AS (
  SELECT u.user_id,u.display_name,u.login_name,coalesce(used.used,0) AS used,coalesce(used.temporary,0) AS temporary,coalesce(used.ending,0) AS ending
  FROM public.product_user_account u LEFT JOIN used ON used.owner_user_id=u.user_id
  WHERE u.status='ACTIVE' AND (search='' AND (used.used IS NOT NULL OR EXISTS(SELECT 1 FROM public.cloud_project_quota q WHERE q.owner_user_id=u.user_id))
   OR search<>'' AND (strpos(lower(u.display_name),lower(search))>0 OR strpos(u.login_name,lower(search))>0))
 ), page AS (SELECT * FROM found ORDER BY used DESC,display_name,user_id LIMIT least(page_size,100) OFFSET skipped)
 SELECT jsonb_build_object('total',(SELECT count(*) FROM found),'items',coalesce((SELECT jsonb_agg(
  jsonb_build_object('userId',user_id,'displayName',display_name,'loginName',login_name,'used',used,'temporary',temporary,'ending',ending,
   'ownLimit',(SELECT project_limit FROM public.cloud_project_quota WHERE owner_user_id=user_id))||public.cloud_project_terms(user_id)
  ORDER BY used DESC,display_name,user_id) FROM page),'[]'::jsonb))
$$;
CREATE FUNCTION public.cloud_project_set_limit(owner_id uuid,projects integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.product_user_account WHERE user_id=owner_id) THEN RETURN false; END IF;
 IF projects IS NULL THEN DELETE FROM public.cloud_project_quota WHERE owner_user_id=owner_id;
 ELSE INSERT INTO public.cloud_project_quota VALUES(owner_id,projects) ON CONFLICT(owner_user_id) DO UPDATE SET project_limit=excluded.project_limit; END IF;
 RETURN true;
END $$;

-- A change of access is counted apart from the calculation rules.
CREATE FUNCTION public.publication_touch_calculation_rule() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE changed text := CASE TG_OP WHEN 'DELETE' THEN OLD.rule_key ELSE NEW.rule_key END;
BEGIN
 PERFORM public.publication_touch(ARRAY[CASE changed WHEN 'ACCOUNT_ACCESS' THEN 'ACCOUNT_ACCESS' ELSE 'CALCULATION_RULE' END]);
 RETURN NULL;
END $$;
DROP TRIGGER publication_clock_rule ON public.calculation_rule_release;
CREATE TRIGGER publication_clock_rule AFTER INSERT OR UPDATE OR DELETE ON public.calculation_rule_release
FOR EACH ROW EXECUTE FUNCTION public.publication_touch_calculation_rule();

CREATE OR REPLACE FUNCTION public.admin_waiting_drafts()
RETURNS TABLE(page text, waiting bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT * FROM (
 SELECT CASE rule_key WHEN 'GRID_CAPACITY' THEN 'rule-capacity' WHEN 'REGION_DATA' THEN 'region-rule' WHEN 'ACCOUNT_ACCESS' THEN 'account-access' ELSE 'rule-measures' END AS page,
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
 UNION ALL SELECT 'CALCULATION_RULE',count(DISTINCT (country_code,rule_key)),max(published_at) FROM public.calculation_rule_release WHERE rule_key<>'ACCOUNT_ACCESS'
 UNION ALL SELECT 'ACCOUNT_ACCESS',count(DISTINCT country_code),max(published_at) FROM public.calculation_rule_release WHERE rule_key='ACCOUNT_ACCESS' HAVING count(*)>0
 UNION ALL SELECT 'PROPOSAL_CATALOG',count(DISTINCT (country_code,kind,entry_id)),max(published_at) FROM public.proposal_catalog_release
 UNION ALL SELECT 'LOAD_POLICY',count(*),max(updated_at) FROM public.load_policy_state WHERE published_payload IS NOT NULL
 UNION ALL SELECT 'STORAGE_THRESHOLD',count(*),max(updated_at) FROM public.storage_threshold_settings
 UNION ALL SELECT 'SIMULATION_PREVIEW_DEFAULTS',count(*),max(updated_at) FROM public.simulation_preview_defaults
$$;

ALTER VIEW public.cloud_project_current OWNER TO yhcpower_app;
REVOKE ALL ON public.cloud_project_current FROM PUBLIC;
ALTER FUNCTION public.cloud_project_terms(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.cloud_project_terms(uuid) FROM PUBLIC;
ALTER FUNCTION public.cloud_project_save(uuid,uuid,text,bigint,text,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.cloud_project_save(uuid,uuid,text,bigint,text,text) FROM PUBLIC;
ALTER FUNCTION public.cloud_project_keep() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.cloud_project_keep() FROM PUBLIC;
ALTER FUNCTION public.cloud_project_usage(text,integer,integer) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.cloud_project_usage(text,integer,integer) FROM PUBLIC;
ALTER FUNCTION public.cloud_project_set_limit(uuid,integer) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.cloud_project_set_limit(uuid,integer) FROM PUBLIC;
ALTER FUNCTION public.publication_touch_calculation_rule() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.publication_touch_calculation_rule() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cloud_project_terms(uuid),public.cloud_project_save(uuid,uuid,text,bigint,text,text),public.cloud_project_usage(text,integer,integer),public.cloud_project_set_limit(uuid,integer) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000147_account_access');
COMMIT;
