BEGIN;
-- Only this iteration's projections disappear. Private scenes, clocks and accounts remain.
DROP FUNCTION public.product_scene_admin_list(jsonb);
DROP FUNCTION public.product_scene_admin_private_delete(uuid,uuid,text);
DELETE FROM public.schema_migration WHERE version='000067_scene_admin_private_list';
COMMIT;

