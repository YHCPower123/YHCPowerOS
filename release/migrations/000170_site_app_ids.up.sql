BEGIN;
-- The sign-in functions compared two fixed WeChat app ids, so the program served one owner only. Both ids now
-- live in one row. It starts with the ids the functions carry here, therefore nothing changes for this site and
-- the previous program keeps working; the program replaces them when a site has WeChat accounts of its own.
CREATE TABLE public.site_app (
 only_row boolean PRIMARY KEY DEFAULT true CHECK(only_row),
 official text NOT NULL CHECK(official ~ '^wx[0-9a-f]{16}$'),
 mini text NOT NULL CHECK(mini ~ '^wx[0-9a-f]{16}$'),
 CHECK(official<>mini)
);
ALTER TABLE public.site_app OWNER TO yhcpower_app;
REVOKE ALL ON public.site_app FROM PUBLIC,yhcpower_runtime;
INSERT INTO public.site_app(official,mini) SELECT
 (SELECT substring(prosrc FROM 'wx[0-9a-f]{16}') FROM pg_proc WHERE oid='public.staging_wechat_desktop_session(text,text)'::regprocedure),
 (SELECT substring(prosrc FROM 'wx[0-9a-f]{16}') FROM pg_proc WHERE proname='product_mini_web_session' AND pronamespace='public'::regnamespace);
CREATE FUNCTION public.site_app_id(kind text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT CASE kind WHEN 'official' THEN official WHEN 'mini' THEN mini END FROM public.site_app
$$;
CREATE FUNCTION public.site_app_set(official_id text, mini_id text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 UPDATE public.site_app SET official=official_id,mini=mini_id WHERE (official,mini) IS DISTINCT FROM (official_id,mini_id)
$$;
ALTER FUNCTION public.site_app_id(text) OWNER TO yhcpower_app;
ALTER FUNCTION public.site_app_set(text,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.site_app_id(text),public.site_app_set(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.site_app_id(text),public.site_app_set(text,text) TO yhcpower_runtime;
-- Replacing a function by its own definition keeps its owner and its rights.
DO $$
DECLARE one record; body text;
BEGIN
 FOR one IN SELECT p.oid,p.proname,a.official,a.mini FROM pg_proc p CROSS JOIN public.site_app a
  WHERE p.pronamespace='public'::regnamespace AND p.prokind='f' AND (strpos(p.prosrc,a.official)>0 OR strpos(p.prosrc,a.mini)>0) LOOP
  body:=pg_get_functiondef(one.oid);
  body:=replace(replace(body,''''||one.official||'''','public.site_app_id(''official'')'),''''||one.mini||'''','public.site_app_id(''mini'')');
  body:=replace(body,''''||one.mini||':''','(public.site_app_id(''mini'')||'':'')');
  IF strpos(body,one.official)>0 OR strpos(body,one.mini)>0 THEN RAISE EXCEPTION 'APP_ID_LEFT_IN %',one.proname; END IF;
  EXECUTE body;
 END LOOP;
END $$;
INSERT INTO public.schema_migration(version) VALUES('000170_site_app_ids');
COMMIT;
