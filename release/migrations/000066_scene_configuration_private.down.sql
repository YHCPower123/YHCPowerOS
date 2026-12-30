BEGIN;
-- Refuse destructive rollback of saved configurations or incremental deletion history.
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.product_scene_configuration_state) OR EXISTS(SELECT 1 FROM public.product_scene_configuration_change)
    OR EXISTS(SELECT 1 FROM public.product_scene_private_state) OR EXISTS(SELECT 1 FROM public.product_scene_private_clock)
    THEN RAISE EXCEPTION 'SCENE_CONFIGURATION_DOWN_HAS_DATA'; END IF;
END $$;
DROP FUNCTION public.product_scene_private_action(text,uuid,uuid,jsonb);
DROP FUNCTION public.product_scene_private_validate(uuid,jsonb,jsonb);
DROP TABLE public.product_scene_private_state;
DROP TABLE public.product_scene_private_clock;
DROP FUNCTION public.product_scene_configuration_action(text,text,bigint,jsonb);
DROP FUNCTION public.product_scene_configuration_validate(jsonb);
DROP TABLE public.product_scene_configuration_change;
DROP TABLE public.product_scene_configuration_state;
DELETE FROM public.schema_migration WHERE version='000066_scene_configuration_private';
COMMIT;
