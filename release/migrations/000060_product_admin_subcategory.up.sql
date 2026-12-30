BEGIN;
-- Exact existing draft subcategory; preserve owner, ACL and query semantics.
CREATE OR REPLACE FUNCTION public.product_catalog_admin_read(filters jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE result jsonb; n bigint; page_size integer; page_offset integer;
BEGIN
  page_size:=COALESCE((filters->>'limit')::integer,50); page_offset:=COALESCE((filters->>'offset')::integer,0);
  IF page_size NOT BETWEEN 1 AND 200 OR page_offset<0 THEN RAISE EXCEPTION 'PRODUCT_INPUT_INVALID'; END IF;
  WITH rows AS (
    SELECT s.*,CASE WHEN current_record IS NULL OR revision>(current_record->>'revision')::bigint THEN 'DRAFT' ELSE current_record->>'status' END AS status
      FROM public.product_catalog_state s
      WHERE (filters->>'category' IS NULL OR category=filters->>'category')
        AND (filters->>'subcategory' IS NULL OR draft_record->'draft'->>'subcategory'=filters->>'subcategory')
        AND (filters->>'brand' IS NULL OR brand=filters->>'brand')
        AND (filters->>'search' IS NULL OR position(lower(filters->>'search') IN lower(name||' '||COALESCE(draft_record->'draft'->>'model',''))) > 0)
  ) SELECT count(*) INTO n FROM rows WHERE filters->>'status' IS NULL OR status=filters->>'status';
  WITH rows AS (
    SELECT s.*,CASE WHEN current_record IS NULL OR revision>(current_record->>'revision')::bigint THEN 'DRAFT' ELSE current_record->>'status' END AS status
      FROM public.product_catalog_state s
      WHERE (filters->>'category' IS NULL OR category=filters->>'category')
        AND (filters->>'subcategory' IS NULL OR draft_record->'draft'->>'subcategory'=filters->>'subcategory')
        AND (filters->>'brand' IS NULL OR brand=filters->>'brand')
        AND (filters->>'search' IS NULL OR position(lower(filters->>'search') IN lower(name||' '||COALESCE(draft_record->'draft'->>'model',''))) > 0)
  ), page AS (SELECT * FROM rows WHERE filters->>'status' IS NULL OR status=filters->>'status' ORDER BY product_id LIMIT page_size OFFSET page_offset)
  SELECT COALESCE(jsonb_agg(jsonb_set(draft_record,'{status}',to_jsonb(status)) || jsonb_build_object('currentStatus',current_record->>'status','currentRevision',(current_record->>'revision')::bigint) ORDER BY product_id),'[]'::jsonb) INTO result FROM page;
  RETURN jsonb_build_object('total',n,'items',result,'limit',page_size,'offset',page_offset);
END $function$;
INSERT INTO public.schema_migration(version) VALUES('000060_product_admin_subcategory');
COMMIT;

