BEGIN;
-- Base data is given out per country. Rules and parameters have the country in their key, so reading names it and
-- erasing needs it. The previous program still works: it asks for less and leaves the country out.
DROP FUNCTION public.data_supply_keys(text);
DROP FUNCTION public.data_supply_erase(text,text,text[]);
DROP FUNCTION public.data_supply_changed(text,text[],boolean);
CREATE FUNCTION public.data_supply_keys(p_name text) RETURNS TABLE(id text, place text, country text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
 CASE p_name
 WHEN 'area-country' THEN RETURN QUERY SELECT c.price_area_object_id::text,NULL::text,c.country_code::text FROM public.catalog_price_area_country c;
 WHEN 'preset' THEN RETURN QUERY SELECT k.object_id::text,NULL::text,k.country_code::text FROM public.simulation_preset_key k WHERE k.current_release_id IS NOT NULL;
 WHEN 'rule' THEN RETURN QUERY SELECT s.rule_key,NULL::text,s.country_code::text FROM public.calculation_rule_state s
  WHERE s.published_revision IS NOT NULL AND s.rule_key IN ('GRID_CAPACITY','REGION_DATA');
 WHEN 'rule-3d' THEN RETURN QUERY SELECT s.rule_key,NULL::text,s.country_code::text FROM public.calculation_rule_state s
  WHERE s.published_revision IS NOT NULL AND s.rule_key IN ('MODELS_3D','SCENES_3D','VISUAL_3D');
 WHEN 'load' THEN RETURN QUERY SELECT l.policy_id::text,NULL::text,l.country_code::text FROM public.load_policy_state l WHERE l.published_payload IS NOT NULL;
 WHEN 'defaults' THEN RETURN QUERY SELECT d.model_code,NULL::text,NULL::text FROM public.simulation_preview_defaults d;
 WHEN 'storage-threshold' THEN RETURN QUERY SELECT t.singleton::text,NULL::text,NULL::text FROM public.storage_threshold_settings t;
 WHEN 'tou-source' THEN RETURN QUERY SELECT t.target_price_area_object_id::text,t.target_price_area_object_id::text,NULL::text FROM public.tou_price_area_source t;
 WHEN 'residential-scope' THEN RETURN QUERY SELECT DISTINCT g.object_id::text,p.payload->>'priceAreaObjectId',g.country_code::text FROM public.residential_tariff_geo_scope g
  JOIN public.catalog_release r USING(object_id) JOIN public.residential_tariff p USING(release_id) WHERE r.status='PUBLISHED';
 WHEN 'product' THEN RETURN QUERY SELECT s.product_id,NULL::text,NULL::text FROM public.product_catalog_state s WHERE s.current_record IS NOT NULL;
 WHEN 'scene' THEN RETURN QUERY SELECT s.scene_id,NULL::text,NULL::text FROM public.product_scene_state s;
 WHEN 'scene-configuration' THEN RETURN QUERY SELECT s.configuration_id::text,NULL::text,NULL::text FROM public.product_scene_configuration_state s WHERE s.current_record IS NOT NULL;
 WHEN 'scene-method' THEN RETURN QUERY SELECT s.scene_id,NULL::text,s.country_code::text FROM public.scene_method_state s WHERE s.current_record IS NOT NULL;
 WHEN 'wind' THEN RETURN QUERY SELECT s.parameter_id,NULL::text,s.country_code::text FROM public.wind_parameter_state s WHERE s.published_revision IS NOT NULL;
 WHEN 'model-file' THEN RETURN QUERY SELECT f.file_id,NULL::text,NULL::text FROM public.model3d_file f;
 WHEN 'article' THEN RETURN QUERY SELECT a.id,NULL::text,NULL::text FROM public.platform_knowledge_article a WHERE a.active_version IS NOT NULL;
 WHEN 'category' THEN RETURN QUERY SELECT c.id,NULL::text,NULL::text FROM public.platform_knowledge_category c;
 END CASE;
END $$;

CREATE FUNCTION public.data_supply_erase(p_table text, p_column text, p_ids text[], p_country text DEFAULT NULL) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET session_replication_role = 'replica' AS $$
DECLARE n bigint;
BEGIN
 IF p_table IN ('catalog_object','catalog_reference_object','catalog_reference_release') THEN RAISE EXCEPTION 'DATA_SUPPLY_TABLE'; END IF;
 EXECUTE format('DELETE FROM %s WHERE %I=ANY($1::%s[])'||CASE WHEN p_country IS NULL THEN '' ELSE ' AND country_code=$2' END,public.data_supply_table(p_table),p_column,public.data_supply_column(p_table,p_column)) USING p_ids,p_country;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;

CREATE FUNCTION public.data_supply_changed(p_clock text, p_ids text[], p_removed boolean, p_country text DEFAULT 'CN') RETURNS void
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
   INSERT INTO public.wind_parameter_clock VALUES(p_country,1) ON CONFLICT(country_code) DO UPDATE SET revision=wind_parameter_clock.revision+1 RETURNING revision INTO n;
   INSERT INTO public.wind_parameter_change VALUES(p_country,item,n) ON CONFLICT(country_code,parameter_id) DO UPDATE SET revision=excluded.revision;
  ELSIF p_clock='method' THEN
   INSERT INTO public.scene_method_clock VALUES(p_country,1) ON CONFLICT(country_code) DO UPDATE SET revision=scene_method_clock.revision+1 RETURNING revision INTO n;
   UPDATE public.scene_method_state SET distribution_revision=n WHERE country_code=p_country AND scene_id=item;
  ELSE RAISE EXCEPTION 'DATA_SUPPLY_CLOCK';
  END IF;
 END LOOP;
END $$;

DO $$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['data_supply_keys(text)','data_supply_erase(text,text,text[],text)','data_supply_changed(text,text[],boolean,text)'] LOOP
  EXECUTE format('ALTER FUNCTION public.%s OWNER TO yhcpower_app',f);
  EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO yhcpower_runtime',f);
 END LOOP;
END $$;
-- Written when only two countries were planned.
ALTER TABLE public.scene_method_clock DROP CONSTRAINT IF EXISTS scene_method_clock_country_code_check;
ALTER TABLE public.scene_method_clock ADD CONSTRAINT scene_method_clock_country_code_check CHECK (country_code ~ '^[A-Z]{2}$');
INSERT INTO public.schema_migration(version) VALUES('000175_data_supply_countries');
COMMIT;
