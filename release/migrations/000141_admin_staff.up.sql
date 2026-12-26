BEGIN;
-- Business staff who may use the admin site, and a record of who signed in or changed something.
CREATE TABLE public.admin_staff (
 user_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id),
 display_name text NOT NULL CHECK(length(btrim(display_name)) BETWEEN 1 AND 40),
 roles text[] NOT NULL CHECK(cardinality(roles)>0 AND roles <@ ARRAY['DATA','RULES','PRODUCTS','CONTENT','OPERATIONS']),
 active boolean NOT NULL DEFAULT true,
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.admin_operation_log (
 log_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 occurred_at timestamptz NOT NULL DEFAULT now(),
 kind text NOT NULL CHECK(kind IN ('LOGIN','CHANGE')),
 user_id uuid NOT NULL,
 person_name text NOT NULL,
 module text NOT NULL,
 action text NOT NULL,
 target text NOT NULL DEFAULT '' CHECK(length(target)<=300),
 succeeded boolean NOT NULL
);
CREATE INDEX admin_operation_log_recent ON public.admin_operation_log(kind,log_id DESC);
-- The scan page only knows the mini-program identity, and the runtime may not read that table.
CREATE FUNCTION public.admin_staff_member(app_id text, member_open_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT app_id = 'wx0000000000000001' AND EXISTS(
  SELECT 1 FROM public.product_mini_member m JOIN public.admin_staff s USING (user_id)
  WHERE m.open_id = member_open_id AND s.active)
$$;
-- Drafts waiting per admin page. Only counts leave the function, so the runtime needs no table rights.
CREATE FUNCTION public.admin_waiting_drafts()
RETURNS TABLE(page text, waiting bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT * FROM (
 SELECT CASE rule_key WHEN 'GRID_CAPACITY' THEN 'rule-capacity' WHEN 'REGION_DATA' THEN 'region-rule' ELSE 'rule-measures' END AS page,
  count(*) AS waiting FROM public.calculation_rule_state WHERE draft IS NOT NULL GROUP BY 1
 UNION ALL SELECT 'load',count(*) FROM public.load_policy_state WHERE draft_payload IS NOT NULL
 UNION ALL SELECT 'products',count(*) FROM public.product_catalog_state WHERE draft_record->>'status'='DRAFT'
 UNION ALL SELECT 'scenes',count(*) FROM public.product_scene_state WHERE draft_record->>'status'='DRAFT'
 UNION ALL SELECT CASE o.category_code WHEN 'PV_FORMAL_DEFAULTS' THEN 'params-pv' WHEN 'CABLE_LOSS_PROFILE' THEN 'params-cable'
   ELSE 'params-coupled' END,count(*) FROM public.simulation_preset_key k JOIN public.catalog_object o USING(object_id)
   WHERE k.draft_release_id IS NOT NULL AND k.removed_at IS NULL GROUP BY 1
 UNION ALL SELECT CASE catalog_type WHEN 'tou-plans' THEN 'tou' ELSE 'proxy-tariffs' END,count(*)
   FROM public.catalog_maintenance_draft_group GROUP BY 1
 UNION ALL SELECT CASE kind WHEN 'TEMPLATE' THEN 'proposal-templates' ELSE 'companies' END,count(*)
  FROM public.proposal_catalog_entry WHERE lifecycle='DRAFT' AND deleted_at IS NULL AND catalog_scope='PLATFORM' GROUP BY 1
 ) counted(page,waiting) WHERE waiting>0
$$;
ALTER TABLE public.admin_staff OWNER TO yhcpower_app;
ALTER TABLE public.admin_operation_log OWNER TO yhcpower_app;
ALTER FUNCTION public.admin_staff_member(text,text) OWNER TO yhcpower_app;
REVOKE ALL ON public.admin_staff,public.admin_operation_log FROM PUBLIC;
ALTER FUNCTION public.admin_waiting_drafts() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.admin_staff_member(text,text),public.admin_waiting_drafts() FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON public.admin_staff TO yhcpower_runtime;
GRANT SELECT,INSERT ON public.admin_operation_log TO yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.admin_staff_member(text,text),public.admin_waiting_drafts() TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000141_admin_staff');
COMMIT;
