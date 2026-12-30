BEGIN;
-- The admin's list of users: newest first, found by name, account or the last digits of the
-- phone, narrowed by edition and day of registration. The phone leaves masked.
CREATE OR REPLACE FUNCTION public.product_account_admin_read(filters jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE page_limit integer; page_offset bigint; wanted_status text; wanted_brand text; wanted_search text;
  wanted_tier text; first_day date; last_day date; result jsonb;
BEGIN
  IF jsonb_typeof(filters) IS DISTINCT FROM 'object'
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(filters) key WHERE key NOT IN ('status','brand','search','limit','offset','tier','registeredFrom','registeredTo'))
    OR (filters ? 'status' AND jsonb_typeof(filters->'status') NOT IN ('string','null'))
    OR (filters ? 'brand' AND jsonb_typeof(filters->'brand') NOT IN ('string','null'))
    OR (filters ? 'search' AND jsonb_typeof(filters->'search') NOT IN ('string','null'))
    OR EXISTS(SELECT 1 FROM jsonb_each(filters) entry WHERE entry.key IN ('tier','registeredFrom','registeredTo')
      AND jsonb_typeof(entry.value) NOT IN ('string','null'))
    OR (filters ? 'limit' AND (jsonb_typeof(filters->'limit') <> 'number' OR filters->>'limit' !~ '^[0-9]+$'))
    OR (filters ? 'offset' AND (jsonb_typeof(filters->'offset') <> 'number' OR filters->>'offset' !~ '^[0-9]+$'))
  THEN RAISE EXCEPTION 'ACCOUNT_INPUT_INVALID'; END IF;
  page_limit:=COALESCE((filters->>'limit')::integer,50);
  page_offset:=COALESCE((filters->>'offset')::bigint,0);
  wanted_status:=filters->>'status'; wanted_brand:=filters->>'brand'; wanted_search:=btrim(filters->>'search');
  wanted_tier:=filters->>'tier'; first_day:=(filters->>'registeredFrom')::date; last_day:=(filters->>'registeredTo')::date;
  IF page_limit NOT BETWEEN 1 AND 200 OR page_offset<0
    OR (wanted_status IS NOT NULL AND wanted_status NOT IN ('PENDING_ACTIVATION','ACTIVE'))
    OR (wanted_tier IS NOT NULL AND wanted_tier NOT IN ('REGISTERED','OEM','TEAM_OEM'))
    OR length(wanted_brand)>120 OR length(wanted_search)>120
  THEN RAISE EXCEPTION 'ACCOUNT_INPUT_INVALID'; END IF;
  WITH filtered AS MATERIALIZED (
    SELECT account.user_id,login_name,display_name,status,created_at,phone.phone
    FROM public.product_user_account account
    LEFT JOIN public.staging_wechat_phone phone USING (user_id)
    LEFT JOIN LATERAL (
      SELECT CASE WHEN bool_or(edition='TEAM') THEN 'TEAM_OEM' WHEN count(*)>0 THEN 'OEM' ELSE 'REGISTERED' END AS tier
      FROM public.product_oem_active_entitlement WHERE administrator_id=account.user_id
    ) entitlement ON true
    WHERE (wanted_status IS NULL OR status=wanted_status)
      AND (wanted_brand IS NULL OR wanted_brand='' OR wanted_brand='源和储')
      AND (wanted_tier IS NULL OR entitlement.tier=wanted_tier)
      AND (first_day IS NULL OR created_at>=first_day::timestamp AT TIME ZONE 'Asia/Shanghai')
      AND (last_day IS NULL OR created_at<(last_day+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
      AND (wanted_search IS NULL OR wanted_search='' OR
        position(lower(wanted_search) in lower(login_name))>0 OR position(lower(wanted_search) in lower(display_name))>0
        OR (wanted_search ~ '^[0-9]{4,11}$' AND right(phone.phone,length(wanted_search))=wanted_search))
  ), page AS (
    SELECT * FROM filtered ORDER BY created_at DESC,user_id LIMIT page_limit OFFSET page_offset
  )
  SELECT jsonb_build_object('total',(SELECT count(*) FROM filtered),'items',COALESCE((
    SELECT jsonb_agg(jsonb_build_object('userId',user_id,'loginName',login_name,'displayName',display_name,
       'status',status,'brand','源和储','expiresAt',NULL,'registeredAt',created_at,
       'phone',left(phone,3)||'****'||right(phone,4)) ORDER BY created_at DESC,user_id) FROM page),'[]'::jsonb)) INTO result;
  RETURN result;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR datetime_field_overflow
  OR invalid_datetime_format THEN RAISE EXCEPTION 'ACCOUNT_INPUT_INVALID';
END $$;
-- Names beside withdrawal requests; the API role cannot read accounts itself.
CREATE FUNCTION public.product_account_names(ids uuid[])
RETURNS TABLE(user_id uuid,display_name text,login_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT account.user_id,account.display_name,account.login_name FROM public.product_user_account account WHERE account.user_id=ANY(ids)
$$;
ALTER FUNCTION public.product_account_names(uuid[]) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.product_account_names(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.product_account_names(uuid[]) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000165_account_directory');
COMMIT;
