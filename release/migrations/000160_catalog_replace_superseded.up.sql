BEGIN;

-- Changing a published price removes the version it replaces. The ordinary API
-- role still may not delete (see 000026): it can only ask to replace a version
-- while the new one is waiting, unpublished, in the same category and scope.
CREATE FUNCTION public.catalog_replace_superseded_release(target_release_id uuid, actor_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, public, pg_temp AS $$
DECLARE target record; preview jsonb;
BEGIN
  SELECT object.category_code,object.scope_type,object.owner_oem_id,release.schema_version INTO target
    FROM public.catalog_release release JOIN public.catalog_object object USING(object_id)
    WHERE release.release_id=target_release_id AND release.status IN ('PUBLISHED','INACTIVE');
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.catalog_release release JOIN public.catalog_object object USING(object_id)
      WHERE release.status='DRAFT' AND object.category_code=target.category_code
        AND object.scope_type=target.scope_type AND object.owner_oem_id IS NOT DISTINCT FROM target.owner_oem_id) THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_REPLACEMENT_DRAFT_REQUIRED';
  END IF;
  CASE target.category_code
    WHEN 'PROXY_TARIFF' THEN
      preview:=public.catalog_proxy_v22_delete_preview(target_release_id);
      IF preview IS NULL THEN RETURN false; END IF;
      PERFORM public.catalog_delete_proxy_v22_exact(target_release_id,preview->>'fingerprint',actor_id);
    WHEN 'TOU_PLAN' THEN
      IF target.schema_version='4.0.0' THEN
        preview:=public.catalog_tou_v4_current_delete_preview(target_release_id);
        IF preview IS NULL THEN RETURN false; END IF;
        PERFORM public.catalog_delete_tou_v4_current_exact(target_release_id,preview->>'fingerprint',actor_id);
      ELSE
        preview:=public.catalog_tou_current_delete_preview(target_release_id);
        IF preview IS NULL THEN RETURN false; END IF;
        PERFORM public.catalog_delete_tou_current_exact(target_release_id,preview->>'fingerprint',actor_id);
      END IF;
    WHEN 'RETAIL_TOU_TARIFF' THEN
      preview:=public.catalog_retail_tou_delete_preview(target_release_id);
      IF preview IS NULL THEN RETURN false; END IF;
      PERFORM public.catalog_delete_retail_tou_exact(target_release_id,preview->>'fingerprint',actor_id);
    WHEN 'REGION_PRICE_AREA_BINDING' THEN
      preview:=public.catalog_geo_binding_delete_preview(target_release_id);
      IF preview IS NULL THEN RETURN false; END IF;
      PERFORM public.catalog_delete_geo_binding_exact(target_release_id,preview->>'fingerprint',actor_id);
    ELSE RAISE EXCEPTION USING MESSAGE='CATALOG_REPLACEMENT_UNSUPPORTED';
  END CASE;
  RETURN true;
END;
$$;
ALTER FUNCTION public.catalog_replace_superseded_release(uuid,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_replace_superseded_release(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_replace_superseded_release(uuid,uuid) TO yhcpower_runtime;
-- Read-only check called by the publish and month-boundary triggers, which run
-- as the API role. Without it no 分时时段 could be published by that role.
GRANT EXECUTE ON FUNCTION public.catalog_tou_monthly_assert_unique(uuid,text,text) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000160_catalog_replace_superseded');
COMMIT;
