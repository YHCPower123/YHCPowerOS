-- Append to migration 000018 with its COMMIT removed. Always ROLLBACK.
SET ROLE yhcpower_runtime;
DO $$
DECLARE draft_id uuid; base_id uuid; target_object_id uuid; deleted_count integer;
BEGIN
  SELECT detail.release_id,detail.base_release_id,release.object_id
    INTO draft_id,base_id,target_object_id
  FROM public.proxy_tariff_v22_detail detail
  JOIN public.catalog_release release USING(release_id)
  JOIN public.catalog_release base ON base.release_id=detail.base_release_id
  WHERE release.status='DRAFT' AND base.status='PUBLISHED'
  ORDER BY detail.release_id LIMIT 1;
  IF draft_id IS NULL THEN
    RAISE EXCEPTION 'No disposable V22 review draft exists for rollback regression';
  END IF;
  UPDATE public.proxy_tariff_v22_detail SET base_release_id=NULL WHERE release_id=draft_id;
  UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=base_id;
  UPDATE public.catalog_release SET status='PUBLISHED',published_at=statement_timestamp(),
    published_by='00000000-0000-4000-8000-000000000009'::uuid
    WHERE release_id=draft_id;
  SELECT public.catalog_purge_proxy_v22_superseded(draft_id,base_id,
    '00000000-0000-4000-8000-000000000009'::uuid) INTO deleted_count;
  IF deleted_count<1 OR EXISTS (SELECT 1 FROM public.catalog_release release
      WHERE release.object_id=target_object_id AND release.release_id<>draft_id) THEN
    RAISE EXCEPTION 'Superseded V22 rows remain after publish';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.catalog_release
      WHERE release_id=draft_id AND status='PUBLISHED') THEN
    RAISE EXCEPTION 'Replacement V22 row was not preserved';
  END IF;
  RAISE NOTICE 'PASS: publish keeps only the replacement and removes superseded V22 rows';
END;
$$;
RESET ROLE;
ROLLBACK;
