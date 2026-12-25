BEGIN;
DO $$
DECLARE one record; body text;
BEGIN
 FOR one IN SELECT p.oid,a.official,a.mini FROM pg_proc p CROSS JOIN public.site_app a
  WHERE p.pronamespace='public'::regnamespace AND p.prokind='f' AND strpos(p.prosrc,'public.site_app_id(')>0 LOOP
  body:=pg_get_functiondef(one.oid);
  body:=replace(replace(body,'public.site_app_id(''official'')',quote_literal(one.official)),'public.site_app_id(''mini'')',quote_literal(one.mini));
  EXECUTE body;
 END LOOP;
END $$;
DROP FUNCTION public.site_app_set(text,text);
DROP FUNCTION public.site_app_id(text);
DROP TABLE public.site_app;
DELETE FROM public.schema_migration WHERE version='000170_site_app_ids';
COMMIT;
