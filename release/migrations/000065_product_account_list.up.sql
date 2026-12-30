BEGIN;
-- Identity owner. Read-only public projection for the existing highest-admin route.
-- Display brand does not confer OEM or commercial grants; account expiry is unknown.
CREATE FUNCTION public.product_account_admin_read(filters jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE page_limit integer; page_offset bigint; wanted_status text; wanted_brand text; wanted_search text; result jsonb;
BEGIN
  IF jsonb_typeof(filters) IS DISTINCT FROM 'object'
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(filters) key WHERE key NOT IN ('status','brand','search','limit','offset'))
    OR (filters ? 'status' AND jsonb_typeof(filters->'status') NOT IN ('string','null'))
    OR (filters ? 'brand' AND jsonb_typeof(filters->'brand') NOT IN ('string','null'))
    OR (filters ? 'search' AND jsonb_typeof(filters->'search') NOT IN ('string','null'))
    OR (filters ? 'limit' AND (jsonb_typeof(filters->'limit') <> 'number' OR filters->>'limit' !~ '^[0-9]+$'))
    OR (filters ? 'offset' AND (jsonb_typeof(filters->'offset') <> 'number' OR filters->>'offset' !~ '^[0-9]+$'))
  THEN RAISE EXCEPTION 'ACCOUNT_INPUT_INVALID'; END IF;
  page_limit:=COALESCE((filters->>'limit')::integer,50);
  page_offset:=COALESCE((filters->>'offset')::bigint,0);
  wanted_status:=filters->>'status'; wanted_brand:=filters->>'brand'; wanted_search:=filters->>'search';
  IF page_limit NOT BETWEEN 1 AND 200 OR page_offset<0
    OR (wanted_status IS NOT NULL AND wanted_status NOT IN ('PENDING_ACTIVATION','ACTIVE'))
    OR length(wanted_brand)>120 OR length(wanted_search)>120
  THEN RAISE EXCEPTION 'ACCOUNT_INPUT_INVALID'; END IF;
  WITH filtered AS MATERIALIZED (
    SELECT user_id,login_name,display_name,status FROM public.product_user_account
    WHERE (wanted_status IS NULL OR status=wanted_status)
      AND (wanted_brand IS NULL OR wanted_brand='' OR wanted_brand='源和储')
      AND (wanted_search IS NULL OR wanted_search='' OR
        position(lower(wanted_search) in lower(login_name))>0 OR position(lower(wanted_search) in lower(display_name))>0)
  ), page AS (
    SELECT * FROM filtered ORDER BY login_name,user_id LIMIT page_limit OFFSET page_offset
  )
  SELECT jsonb_build_object('total',(SELECT count(*) FROM filtered),'items',COALESCE((
    SELECT jsonb_agg(jsonb_build_object('userId',user_id,'loginName',login_name,'displayName',display_name,
       'status',status,'brand','源和储','expiresAt',NULL) ORDER BY login_name,user_id) FROM page),'[]'::jsonb)) INTO result;
  RETURN result;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RAISE EXCEPTION 'ACCOUNT_INPUT_INVALID';
END $$;
ALTER FUNCTION public.product_account_admin_read(jsonb) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_account_admin_read(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_account_admin_read(jsonb) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000065_product_account_list');
COMMIT;
