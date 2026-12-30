BEGIN;
-- Same trap as 000163, for calculation packages and climate data. A database filled from the handover numbers
-- them lower than the copies in the installer (packages up to 94, climate 23) and names a placeholder as their
-- author. Desktops then refuse the packages, ignore the climate data, and show a warning. This puts the numbers
-- above anything shipped and restores the author; the contents stay as they are. Also called by site.sh after
-- it loads the base data. Repeating it changes nothing.
CREATE FUNCTION public.align_with_shipped_data() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE placeholder constant uuid := '00000000-0000-4000-8000-000000000001';
 author constant uuid := '4e2fd8ef-4a2f-4134-be12-4abf20f0ef0b';
BEGIN
 -- Published versions are locked against edits; only their author is corrected here.
 ALTER TABLE public.catalog_release DISABLE TRIGGER USER;
 ALTER TABLE public.simulation_preset_value DISABLE TRIGGER USER;
 UPDATE public.catalog_release r SET published_by=author
  FROM public.simulation_preset_value v WHERE v.release_id=r.release_id AND r.published_by=placeholder;
 UPDATE public.simulation_preset_value SET updated_by=author WHERE updated_by=placeholder;
 ALTER TABLE public.simulation_preset_value ENABLE TRIGGER USER;
 ALTER TABLE public.catalog_release ENABLE TRIGGER USER;
 UPDATE public.simulation_preset_key SET revision=revision+1000 WHERE revision<1000;
 UPDATE public.weather_resource_revision SET revision=revision+1000 WHERE revision<1000;
END $$;
ALTER FUNCTION public.align_with_shipped_data() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.align_with_shipped_data() FROM PUBLIC;
DO $$ BEGIN PERFORM public.align_with_shipped_data(); END $$;
INSERT INTO public.schema_migration(version) VALUES('000168_shipped_revision_floor');
COMMIT;
