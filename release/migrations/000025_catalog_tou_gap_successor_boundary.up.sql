BEGIN;

-- 000023 bounded a deleted TOU release's absence by its own valid_to. That
-- could expose an older release between valid_to and the next formal version.
-- Keep the original preview body as a helper unavailable to runtime;
-- the public preview and delete transaction both use the corrected boundary.
ALTER FUNCTION public.catalog_tou_current_delete_preview(uuid)
  RENAME TO catalog_tou_current_delete_preview_base;
REVOKE ALL ON FUNCTION public.catalog_tou_current_delete_preview_base(uuid)
  FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_tou_current_delete_preview_base(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

CREATE FUNCTION public.catalog_tou_current_delete_preview(target_release_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE original jsonb; patched jsonb; next_formal_start timestamptz;
BEGIN
  original:=public.catalog_tou_current_delete_preview_base(target_release_id);
  IF original IS NULL THEN RETURN NULL; END IF;
  SELECT min(release.valid_from) INTO next_formal_start
    FROM public.tou_plan_v3 plan
    JOIN public.catalog_release release USING(release_id)
    JOIN public.catalog_object object USING(object_id)
    WHERE plan.price_area_object_id=(original->>'sourcePriceAreaObjectId')::uuid
      AND release.release_id<>target_release_id AND release.status='PUBLISHED'
      AND release.schema_version='3.0.0' AND object.category_code='TOU_PLAN'
      AND object.scope_type=original->>'scopeType'
      AND object.owner_oem_id IS NOT DISTINCT FROM (original->>'ownerOemId')::uuid
      AND release.valid_from>(original->>'validFrom')::timestamptz;
  -- Do not use the deleted release's validTo. An older published version must
  -- stay hidden until the next formal successor (or indefinitely if none).
  patched:=jsonb_set(original,'{gapValidTo}',
    coalesce(to_jsonb(next_formal_start),'null'::jsonb));
  patched:=jsonb_set(patched,'{nextFormalValidFrom}',
    coalesce(to_jsonb(next_formal_start),'null'::jsonb));
  -- The base fingerprint binds the complete private snapshot (all periods,
  -- source records and target fields). Do not derive one from the abbreviated
  -- public preview alone.
  RETURN jsonb_set(patched,'{fingerprint}',
    to_jsonb(md5(jsonb_build_array(original->>'fingerprint',next_formal_start)::text)));
END;
$$;
ALTER FUNCTION public.catalog_tou_current_delete_preview(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_tou_current_delete_preview(uuid)
  FROM PUBLIC,yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.catalog_tou_current_delete_preview(uuid)
  TO yhcpower_app,yhcpower_catalog_delete_owner;

INSERT INTO public.schema_migration(version) VALUES ('000025_catalog_tou_gap_successor_boundary');
COMMIT;
