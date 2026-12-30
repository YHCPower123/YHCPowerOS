BEGIN;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.scene_method_state) THEN
    RAISE EXCEPTION 'SCENE_METHODS_ROLLBACK_HAS_DATA';
  END IF;
END $$;
DROP FUNCTION public.scene_methods_write(text,text,text,bigint,jsonb,uuid);
DROP FUNCTION public.scene_methods_changes(text,bigint,bigint,int);
DROP FUNCTION public.scene_methods_head(text);
DROP FUNCTION public.scene_methods_state(text,text);
DROP TABLE public.scene_method_state;
DROP TABLE public.scene_method_clock;
DROP FUNCTION public.scene_methods_valid_configuration(jsonb);
DELETE FROM public.schema_migration WHERE version='000061_scene_methods';
COMMIT;
