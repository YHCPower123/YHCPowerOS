BEGIN;

-- Published source facts remain immutable. Only the existing restricted
-- maintenance owner can change displayName, through the scoped function below.
CREATE FUNCTION public.spot_name_immutable_payload()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target_status text;
BEGIN
  SELECT status INTO target_status FROM public.catalog_release
    WHERE release_id=CASE WHEN TG_OP='INSERT' THEN NEW.release_id ELSE OLD.release_id END;
  IF target_status='DRAFT' THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND target_status='PUBLISHED'
      AND current_user='yhcpower_catalog_delete_owner'
      AND NEW.release_id=OLD.release_id
      AND (NEW.payload-'displayName')=(OLD.payload-'displayName')
      AND jsonb_typeof(NEW.payload->'displayName')='string'
      AND length(btrim(NEW.payload->>'displayName')) BETWEEN 1 AND 200
      AND NEW.payload->>'displayName'=btrim(NEW.payload->>'displayName') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
END;
$$;
REVOKE ALL ON FUNCTION public.spot_name_immutable_payload() FROM PUBLIC,yhcpower_runtime;
DROP TRIGGER realtime_price_immutable_trigger ON public.realtime_price_month;
CREATE TRIGGER realtime_price_immutable_trigger BEFORE INSERT OR UPDATE ON public.realtime_price_month
  FOR EACH ROW EXECUTE FUNCTION public.spot_name_immutable_payload();

CREATE FUNCTION public.catalog_rename_spot_node(
  p_country text,p_node uuid,p_scope text,p_owner uuid,p_revision bigint,
  p_release_ids uuid[],p_name text,p_actor uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actual_revision bigint; actual_ids uuid[]; changed integer;
BEGIN
  IF p_country IS NULL OR p_country!~'^[A-Z]{2}$' OR p_node IS NULL OR p_actor IS NULL
      OR p_scope NOT IN ('GLOBAL','OEM') OR p_scope IS NULL
      OR (p_scope='GLOBAL' AND p_owner IS NOT NULL) OR (p_scope='OEM' AND p_owner IS NULL)
      OR p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 200 OR p_name<>btrim(p_name)
      OR p_release_ids IS NULL OR cardinality(p_release_ids)=0 THEN
    RAISE EXCEPTION USING MESSAGE='SPOT_NAME_SELECTION_INVALID';
  END IF;
  SELECT revision INTO actual_revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE;
  IF actual_revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION USING MESSAGE='VERSION_CONFLICT';
  END IF;
  PERFORM p.release_id FROM public.realtime_price_month p
    JOIN public.catalog_release cr USING(release_id) JOIN public.catalog_object co USING(object_id)
    WHERE p.country_code=p_country AND p.node_id=p_node AND co.object_id=p_node
      AND co.category_code='REALTIME_TARIFF' AND co.scope_type=p_scope
      AND co.owner_oem_id IS NOT DISTINCT FROM p_owner AND cr.status IN ('DRAFT','PUBLISHED')
    ORDER BY p.release_id FOR UPDATE OF p,cr;
  SELECT array_agg(p.release_id ORDER BY p.release_id) INTO actual_ids
    FROM public.realtime_price_month p JOIN public.catalog_release cr USING(release_id)
    JOIN public.catalog_object co USING(object_id)
    WHERE p.country_code=p_country AND p.node_id=p_node AND co.object_id=p_node
      AND co.category_code='REALTIME_TARIFF' AND co.scope_type=p_scope
      AND co.owner_oem_id IS NOT DISTINCT FROM p_owner AND cr.status IN ('DRAFT','PUBLISHED');
  IF actual_ids IS NULL OR actual_ids IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(p_release_ids) x) THEN
    RAISE EXCEPTION USING MESSAGE='VERSION_CONFLICT';
  END IF;
  UPDATE public.realtime_price_month SET payload=jsonb_set(payload,'{displayName}',to_jsonb(p_name),false)
    WHERE release_id=ANY(actual_ids) AND payload->>'displayName' IS DISTINCT FROM p_name;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed>0 THEN
    UPDATE public.catalog_formal_data_revision SET revision=revision+1,source_updated_at=statement_timestamp()
      WHERE singleton=true;
  END IF;
  RETURN changed;
END;
$$;
ALTER FUNCTION public.catalog_rename_spot_node(text,uuid,text,uuid,bigint,uuid[],text,uuid)
  OWNER TO yhcpower_catalog_delete_owner;
REVOKE ALL ON FUNCTION public.catalog_rename_spot_node(text,uuid,text,uuid,bigint,uuid[],text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_rename_spot_node(text,uuid,text,uuid,bigint,uuid[],text,uuid) TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES('000056_spot_node_display_name');
COMMIT;
