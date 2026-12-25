BEGIN;
-- Base data given to sites that run the open-source edition, and taken in by them (platform-api data_supply/).

-- At the site that gives data out: who may have what. The code itself is never stored.
CREATE TABLE public.data_grant (
 grant_id uuid PRIMARY KEY,
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
 code_sha256 text UNIQUE CHECK (code_sha256 ~ '^[0-9a-f]{64}$'),
 code_hint text NOT NULL DEFAULT '',
 sample boolean NOT NULL DEFAULT false,
 kinds text[] NOT NULL,
 provinces text[] NOT NULL,
 expires_on date,
 active boolean NOT NULL DEFAULT true,
 note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
 revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT data_grant_code_ck CHECK (sample = (code_sha256 IS NULL))
);
CREATE UNIQUE INDEX data_grant_one_sample ON public.data_grant(sample) WHERE sample;
-- The sample every new site may load without a code: one province. The owner may change it.
INSERT INTO public.data_grant(grant_id,name,sample,kinds,provinces)
VALUES('00000000-0000-4000-8000-000000000173','示例数据',true,ARRAY['prices','market','climate','products'],ARRAY['CN_P_37']);

-- What each of them took on each day; also the daily limit.
CREATE TABLE public.data_grant_use (
 grant_id uuid NOT NULL REFERENCES public.data_grant(grant_id) ON DELETE CASCADE,
 day date NOT NULL,
 checks integer NOT NULL DEFAULT 0,
 files integer NOT NULL DEFAULT 0,
 bytes bigint NOT NULL DEFAULT 0,
 site text NOT NULL DEFAULT '',
 address text NOT NULL DEFAULT '',
 last_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(grant_id,day)
);

-- At the site that takes data in: what came from outside, to tell it from what this site's own people changed.
CREATE TABLE public.data_supply_unit (
 kind text NOT NULL,
 unit text NOT NULL,
 provinces text[] NOT NULL,
 digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
 received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(kind,unit)
);
CREATE TABLE public.data_supply_part (
 kind text NOT NULL,
 province text NOT NULL,
 sha256 text NOT NULL,
 kept integer NOT NULL DEFAULT 0,
 received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(kind,province)
);
CREATE TABLE public.data_supply_state (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 state jsonb NOT NULL DEFAULT '{}'::jsonb
);
INSERT INTO public.data_supply_state DEFAULT VALUES;

-- The program may not change published base data directly; the guards on these tables expect a draft that is
-- published step by step. Data that was already published elsewhere is written as it is, through the functions
-- below, and only to the tables listed here. No table of users, orders or settings is among them.
CREATE FUNCTION public.data_supply_table(p_table text) RETURNS regclass
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
 IF p_table <> ALL (ARRAY['catalog_object','catalog_reference_object','catalog_reference_release','catalog_release','catalog_release_source',
  'catalog_release_business_month','catalog_tou_monthly_stop','admin_region','price_area','catalog_price_area_country','region_price_area_binding_v2',
  'proxy_tariff_rule','simulation_preset_key','simulation_preset_value','coupled_parameter_suite','calculation_rule_state','calculation_rule_release',
  'load_policy_state','simulation_preview_defaults','storage_threshold_settings','tou_plan_v3','tou_period_v3','tou_plan_v4','tou_period_v4',
  'tou_price_area_source','proxy_tariff_v3','proxy_tariff_rate_v3','proxy_tariff_component_v3','proxy_tariff_v22_detail','residential_tariff',
  'residential_tariff_geo_scope','realtime_price_month','mechanism_price','esg_market_reference','province_carbon_reference','storage_revenue_reference',
  'product_catalog_state','product_catalog_source_evidence','product_scene_state','product_scene_reference','product_scene_configuration_state',
  'scene_method_state','wind_parameter_state','wind_regional_parameter','wind_product_curve','wind_product_profile','model3d_file',
  'platform_knowledge_article','platform_knowledge_version','platform_knowledge_category']) THEN
  RAISE EXCEPTION 'DATA_SUPPLY_TABLE';
 END IF;
 RETURN ('public.'||quote_ident(p_table))::regclass;
END $$;

CREATE FUNCTION public.data_supply_column(p_table text, p_column text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE found text;
BEGIN
 SELECT format_type(atttypid,NULL) INTO found FROM pg_attribute
  WHERE attrelid=public.data_supply_table(p_table) AND attname=p_column AND attnum>0 AND NOT attisdropped;
 IF found IS NULL THEN RAISE EXCEPTION 'DATA_SUPPLY_COLUMN'; END IF;
 RETURN found;
END $$;

CREATE FUNCTION public.data_supply_read(p_table text, p_column text, p_ids text[]) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET timezone = 'UTC' AS $$
BEGIN
 RETURN QUERY EXECUTE format('SELECT to_jsonb(t) FROM %s t WHERE t.%I=ANY($1::%s[])',
  public.data_supply_table(p_table),p_column,public.data_supply_column(p_table,p_column)) USING p_ids;
END $$;

-- The published rows of content that has keys of its own, and the price area they belong to.
CREATE FUNCTION public.data_supply_keys(p_name text) RETURNS TABLE(id text, place text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
 CASE p_name
 WHEN 'area-country' THEN RETURN QUERY SELECT c.price_area_object_id::text,NULL::text FROM public.catalog_price_area_country c WHERE c.country_code='CN';
 WHEN 'preset' THEN RETURN QUERY SELECT k.object_id::text,NULL::text FROM public.simulation_preset_key k WHERE k.country_code='CN' AND k.current_release_id IS NOT NULL;
 WHEN 'rule' THEN RETURN QUERY SELECT s.rule_key,NULL::text FROM public.calculation_rule_state s
  WHERE s.country_code='CN' AND s.published_revision IS NOT NULL AND s.rule_key IN ('GRID_CAPACITY','REGION_DATA');
 WHEN 'rule-3d' THEN RETURN QUERY SELECT s.rule_key,NULL::text FROM public.calculation_rule_state s
  WHERE s.country_code='CN' AND s.published_revision IS NOT NULL AND s.rule_key IN ('MODELS_3D','SCENES_3D','VISUAL_3D');
 WHEN 'load' THEN RETURN QUERY SELECT l.policy_id::text,NULL::text FROM public.load_policy_state l WHERE l.country_code='CN' AND l.published_payload IS NOT NULL;
 WHEN 'defaults' THEN RETURN QUERY SELECT d.model_code,NULL::text FROM public.simulation_preview_defaults d;
 WHEN 'storage-threshold' THEN RETURN QUERY SELECT t.singleton::text,NULL::text FROM public.storage_threshold_settings t;
 WHEN 'tou-source' THEN RETURN QUERY SELECT t.target_price_area_object_id::text,t.target_price_area_object_id::text FROM public.tou_price_area_source t;
 WHEN 'residential-scope' THEN RETURN QUERY SELECT DISTINCT g.object_id::text,p.payload->>'priceAreaObjectId' FROM public.residential_tariff_geo_scope g
  JOIN public.catalog_release r USING(object_id) JOIN public.residential_tariff p USING(release_id) WHERE r.status='PUBLISHED' AND g.country_code='CN';
 WHEN 'product' THEN RETURN QUERY SELECT s.product_id,NULL::text FROM public.product_catalog_state s WHERE s.current_record IS NOT NULL;
 WHEN 'scene' THEN RETURN QUERY SELECT s.scene_id,NULL::text FROM public.product_scene_state s;
 WHEN 'scene-configuration' THEN RETURN QUERY SELECT s.configuration_id::text,NULL::text FROM public.product_scene_configuration_state s WHERE s.current_record IS NOT NULL;
 WHEN 'scene-method' THEN RETURN QUERY SELECT s.scene_id,NULL::text FROM public.scene_method_state s WHERE s.country_code='CN' AND s.current_record IS NOT NULL;
 WHEN 'wind' THEN RETURN QUERY SELECT s.parameter_id,NULL::text FROM public.wind_parameter_state s WHERE s.country_code='CN' AND s.published_revision IS NOT NULL;
 WHEN 'model-file' THEN RETURN QUERY SELECT f.file_id,NULL::text FROM public.model3d_file f;
 WHEN 'article' THEN RETURN QUERY SELECT a.id,NULL::text FROM public.platform_knowledge_article a WHERE a.active_version IS NOT NULL;
 WHEN 'category' THEN RETURN QUERY SELECT c.id,NULL::text FROM public.platform_knowledge_category c;
 END CASE;
END $$;

-- Published rows go in as they are, so the guards for step-by-step publishing and the reference checks do not run.
CREATE FUNCTION public.data_supply_erase(p_table text, p_column text, p_ids text[]) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET session_replication_role = 'replica' AS $$
DECLARE n bigint;
BEGIN
 IF p_table IN ('catalog_object','catalog_reference_object','catalog_reference_release') THEN RAISE EXCEPTION 'DATA_SUPPLY_TABLE'; END IF;
 EXECUTE format('DELETE FROM %s WHERE %I=ANY($1::%s[])',public.data_supply_table(p_table),p_column,public.data_supply_column(p_table,p_column)) USING p_ids;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;

CREATE FUNCTION public.data_supply_write(p_table text, p_columns text[], p_rows jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET session_replication_role = 'replica' AS $$
DECLARE n bigint; listed text;
BEGIN
 PERFORM public.data_supply_column(p_table,c) FROM unnest(p_columns) c;
 -- Columns that the database works out itself are left to it.
 SELECT string_agg(quote_ident(attname),',') INTO listed FROM pg_attribute
  WHERE attrelid=public.data_supply_table(p_table) AND attname=ANY(p_columns) AND attgenerated='';
 EXECUTE format('INSERT INTO %1$s(%2$s) SELECT %2$s FROM jsonb_populate_recordset(NULL::%1$s,$1)%3$s',public.data_supply_table(p_table),listed,
  CASE WHEN p_table IN ('catalog_object','catalog_reference_object','catalog_reference_release') THEN ' ON CONFLICT DO NOTHING' ELSE '' END) USING p_rows;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;

-- Desktops and web pages ask what changed since a number; every changed row gets a new one.
CREATE FUNCTION public.data_supply_changed(p_clock text, p_ids text[], p_removed boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE item text; n bigint;
BEGIN
 FOREACH item IN ARRAY p_ids LOOP
  IF p_clock='product' THEN
   UPDATE public.product_catalog_clock SET revision=revision+1 RETURNING revision INTO n;
   INSERT INTO public.product_catalog_change VALUES(item,n,CASE WHEN p_removed THEN 'DELETE' ELSE 'UPSERT' END)
    ON CONFLICT(product_id) DO UPDATE SET revision=excluded.revision,action=excluded.action;
  ELSIF p_clock='scene' THEN
   UPDATE public.product_scene_clock SET revision=revision+1 RETURNING revision INTO n;
   INSERT INTO public.product_scene_change VALUES(item,n) ON CONFLICT(scene_id) DO UPDATE SET revision=excluded.revision;
  ELSIF p_clock='configuration' THEN
   UPDATE public.product_scene_clock SET revision=revision+1 RETURNING revision INTO n;
   INSERT INTO public.product_scene_configuration_change VALUES(item::uuid,n) ON CONFLICT(configuration_id) DO UPDATE SET revision=excluded.revision;
  ELSIF p_clock='wind' THEN
   INSERT INTO public.wind_parameter_clock VALUES('CN',1) ON CONFLICT(country_code) DO UPDATE SET revision=wind_parameter_clock.revision+1 RETURNING revision INTO n;
   INSERT INTO public.wind_parameter_change VALUES('CN',item,n) ON CONFLICT(country_code,parameter_id) DO UPDATE SET revision=excluded.revision;
  ELSIF p_clock='method' THEN
   INSERT INTO public.scene_method_clock VALUES('CN',1) ON CONFLICT(country_code) DO UPDATE SET revision=scene_method_clock.revision+1 RETURNING revision INTO n;
   UPDATE public.scene_method_state SET distribution_revision=n WHERE country_code='CN' AND scene_id=item;
  ELSE RAISE EXCEPTION 'DATA_SUPPLY_CLOCK';
  END IF;
 END LOOP;
END $$;

-- Tell every client that data changed; the price packages are built again from the new number.
CREATE FUNCTION public.data_supply_published(p_kinds text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
 -- Installed desktops carry packages numbered up to 100000; see 000163.
 UPDATE public.catalog_formal_data_revision SET revision=greatest(revision,100000)+1,source_updated_at=clock_timestamp();
 UPDATE public.catalog_ui_generation SET generation=generation+1,source_updated_at=clock_timestamp();
 UPDATE public.platform_knowledge_head SET revision=revision+1 WHERE 'KNOWLEDGE'=ANY(p_kinds);
 UPDATE public.weather_resource_revision SET revision=greatest(revision,1000)+1 WHERE 'WEATHER_RESOURCE'=ANY(p_kinds);
 PERFORM public.publication_touch(ARRAY(SELECT k FROM unnest(p_kinds) k WHERE k NOT IN ('KNOWLEDGE','WEATHER_RESOURCE')));
END $$;

DO $$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['data_supply_table(text)','data_supply_column(text,text)','data_supply_read(text,text,text[])','data_supply_keys(text)',
  'data_supply_erase(text,text,text[])','data_supply_write(text,text[],jsonb)','data_supply_changed(text,text[],boolean)','data_supply_published(text[])'] LOOP
  EXECUTE format('ALTER FUNCTION public.%s OWNER TO yhcpower_app',f);
  EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO yhcpower_runtime',f);
 END LOOP;
 FOREACH f IN ARRAY ARRAY['data_grant','data_grant_use','data_supply_unit','data_supply_part','data_supply_state'] LOOP
  EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',f);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO yhcpower_runtime',f);
 END LOOP;
END $$;
INSERT INTO public.schema_migration(version) VALUES('000173_data_supply');
COMMIT;
