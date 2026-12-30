BEGIN;
-- One counter per kind of published content. Whatever publishes, stops or removes something that
-- clients use moves the counter in the same transaction, so desktop and web ask one small question
-- ("has anything changed?") instead of one per kind.
CREATE TABLE public.publication_clock (
 kind text PRIMARY KEY CHECK (kind ~ '^[A-Z][A-Z0-9_]{1,63}$'),
 sequence bigint NOT NULL CHECK (sequence > 0),
 changed_at timestamptz NOT NULL
);

CREATE FUNCTION public.publication_touch(kinds text[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 INSERT INTO public.publication_clock(kind,sequence,changed_at)
 SELECT kind,1,clock_timestamp() FROM (SELECT DISTINCT kind FROM unnest(kinds) AS given(kind) WHERE kind IS NOT NULL) named
 ORDER BY kind
 ON CONFLICT(kind) DO UPDATE SET sequence=public.publication_clock.sequence+1,changed_at=excluded.changed_at
$$;

-- Tables whose every change is a publication: the kind is the trigger argument.
CREATE FUNCTION public.publication_touch_kind() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
 PERFORM public.publication_touch(ARRAY[TG_ARGV[0]]);
 RETURN NULL;
END $$;

-- Catalog releases: the kind is the category of the object. Drafts are nobody's business yet.
CREATE FUNCTION public.publication_touch_release() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
 IF TG_OP = 'INSERT' THEN
  PERFORM public.publication_touch(ARRAY(SELECT o.category_code FROM created r JOIN public.catalog_object o USING(object_id)
   WHERE r.status <> 'DRAFT'));
 ELSIF TG_OP = 'DELETE' THEN
  PERFORM public.publication_touch(ARRAY(SELECT o.category_code FROM removed r JOIN public.catalog_object o USING(object_id)
   WHERE r.status <> 'DRAFT'));
 ELSE
  PERFORM public.publication_touch(ARRAY(SELECT o.category_code FROM public.catalog_object o
   WHERE o.object_id IN (SELECT object_id FROM created WHERE status <> 'DRAFT'
    UNION ALL SELECT object_id FROM removed WHERE status <> 'DRAFT')));
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER publication_clock_release_insert AFTER INSERT ON public.catalog_release
REFERENCING NEW TABLE AS created FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_release();
CREATE TRIGGER publication_clock_release_update AFTER UPDATE ON public.catalog_release
REFERENCING OLD TABLE AS removed NEW TABLE AS created FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_release();
CREATE TRIGGER publication_clock_release_delete AFTER DELETE ON public.catalog_release
REFERENCING OLD TABLE AS removed FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_release();

-- Time-of-use periods also change through these three tables, without a release changing.
CREATE TRIGGER publication_clock_tou_source AFTER INSERT OR UPDATE OR DELETE ON public.tou_price_area_source
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('TOU_PLAN');
CREATE TRIGGER publication_clock_tou_stop AFTER INSERT OR UPDATE OR DELETE ON public.catalog_tou_monthly_stop
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('TOU_PLAN');
CREATE FUNCTION public.publication_touch_absence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
 PERFORM public.publication_touch(ARRAY[CASE WHEN TG_OP = 'DELETE' THEN OLD.category_code ELSE NEW.category_code END]);
 RETURN NULL;
END $$;
CREATE TRIGGER publication_clock_absence AFTER INSERT OR UPDATE OR DELETE ON public.catalog_current_absence
FOR EACH ROW EXECUTE FUNCTION public.publication_touch_absence();

-- Parameter sets and capability packs can be stopped or removed without their release changing.
CREATE FUNCTION public.publication_touch_preset() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
 PERFORM public.publication_touch(ARRAY[NEW.category_code]);
 RETURN NULL;
END $$;
CREATE TRIGGER publication_clock_preset AFTER UPDATE ON public.simulation_preset_key FOR EACH ROW
WHEN (OLD.current_release_id IS DISTINCT FROM NEW.current_release_id OR OLD.stopped IS DISTINCT FROM NEW.stopped
 OR OLD.removed_at IS DISTINCT FROM NEW.removed_at)
EXECUTE FUNCTION public.publication_touch_preset();

-- Content with a revision counter of its own.
CREATE TRIGGER publication_clock_product AFTER INSERT OR UPDATE ON public.product_catalog_clock
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('PRODUCT');
CREATE TRIGGER publication_clock_scene AFTER INSERT OR UPDATE ON public.product_scene_clock
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('PRODUCT_SCENE');
CREATE TRIGGER publication_clock_scene_method AFTER INSERT OR UPDATE ON public.scene_method_clock
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('SCENE_METHOD');
CREATE TRIGGER publication_clock_wind AFTER INSERT OR UPDATE ON public.wind_parameter_clock
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('WIND_PARAMETER');
CREATE TRIGGER publication_clock_weather AFTER INSERT OR UPDATE ON public.weather_resource_revision
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('WEATHER_RESOURCE');
CREATE TRIGGER publication_clock_knowledge AFTER INSERT OR UPDATE ON public.platform_knowledge_head
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('KNOWLEDGE');

-- Content that keeps its published versions in a table of their own.
CREATE TRIGGER publication_clock_rule AFTER INSERT OR UPDATE OR DELETE ON public.calculation_rule_release
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('CALCULATION_RULE');
CREATE TRIGGER publication_clock_proposal AFTER INSERT OR UPDATE OR DELETE ON public.proposal_catalog_release
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('PROPOSAL_CATALOG');
CREATE TRIGGER publication_clock_proposal_entry AFTER UPDATE ON public.proposal_catalog_entry FOR EACH ROW
WHEN (OLD.lifecycle IS DISTINCT FROM NEW.lifecycle OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
EXECUTE FUNCTION public.publication_touch_kind('PROPOSAL_CATALOG');
CREATE TRIGGER publication_clock_load AFTER UPDATE ON public.load_policy_state FOR EACH ROW
WHEN (OLD.published_revision IS DISTINCT FROM NEW.published_revision
 OR OLD.published_payload IS DISTINCT FROM NEW.published_payload)
EXECUTE FUNCTION public.publication_touch_kind('LOAD_POLICY');
CREATE TRIGGER publication_clock_load_rows AFTER INSERT OR DELETE ON public.load_policy_state
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('LOAD_POLICY');

-- Settings that take effect as soon as they are saved.
CREATE TRIGGER publication_clock_storage_threshold AFTER INSERT OR UPDATE ON public.storage_threshold_settings
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('STORAGE_THRESHOLD');
CREATE TRIGGER publication_clock_preview_defaults AFTER INSERT OR UPDATE OR DELETE ON public.simulation_preview_defaults
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('SIMULATION_PREVIEW_DEFAULTS');
CREATE TRIGGER publication_clock_home_info AFTER INSERT OR UPDATE ON public.desktop_home_info
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('HOME_INFO');
CREATE TRIGGER publication_clock_announcement AFTER INSERT OR UPDATE ON public.login_announcement
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('LOGIN_ANNOUNCEMENT');
CREATE TRIGGER publication_clock_contact AFTER INSERT OR UPDATE ON public.platform_contact_settings
FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('PLATFORM_CONTACT');

-- What is published now, per kind: how much, and when it last changed.
CREATE FUNCTION public.publication_status()
RETURNS TABLE(kind text, published bigint, last_published timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT o.category_code,count(*) FILTER (WHERE r.status='PUBLISHED'),max(r.published_at)
 FROM public.catalog_release r JOIN public.catalog_object o USING(object_id) WHERE r.status<>'DRAFT' GROUP BY 1
 UNION ALL SELECT 'PRODUCT',count(*),max(updated_at) FROM public.product_catalog_state WHERE current_record IS NOT NULL
 UNION ALL SELECT 'PRODUCT_SCENE',(SELECT count(*) FROM public.product_scene_state WHERE current_record IS NOT NULL)
  +(SELECT count(*) FROM public.product_scene_configuration_state WHERE current_record IS NOT NULL),NULL
 UNION ALL SELECT 'SCENE_METHOD',count(*),max(updated_at) FROM public.scene_method_state WHERE current_record IS NOT NULL
 UNION ALL SELECT 'WIND_PARAMETER',count(*),max(updated_at) FROM public.wind_parameter_state WHERE published_revision IS NOT NULL
 UNION ALL SELECT 'WEATHER_RESOURCE',count(*),max(updated_at) FROM public.weather_resource_current
 UNION ALL SELECT 'KNOWLEDGE',(SELECT count(*) FROM public.platform_knowledge_article WHERE active_version IS NOT NULL),
  (SELECT max(published_at) FROM public.platform_knowledge_version)
 UNION ALL SELECT 'CALCULATION_RULE',count(DISTINCT (country_code,rule_key)),max(published_at) FROM public.calculation_rule_release
 UNION ALL SELECT 'PROPOSAL_CATALOG',count(DISTINCT (country_code,kind,entry_id)),max(published_at) FROM public.proposal_catalog_release
 UNION ALL SELECT 'LOAD_POLICY',count(*),max(updated_at) FROM public.load_policy_state WHERE published_payload IS NOT NULL
 UNION ALL SELECT 'STORAGE_THRESHOLD',count(*),max(updated_at) FROM public.storage_threshold_settings
 UNION ALL SELECT 'SIMULATION_PREVIEW_DEFAULTS',count(*),max(updated_at) FROM public.simulation_preview_defaults
$$;

ALTER TABLE public.publication_clock OWNER TO yhcpower_app;
ALTER FUNCTION public.publication_touch(text[]) OWNER TO yhcpower_app;
ALTER FUNCTION public.publication_touch_kind() OWNER TO yhcpower_app;
ALTER FUNCTION public.publication_touch_release() OWNER TO yhcpower_app;
ALTER FUNCTION public.publication_touch_absence() OWNER TO yhcpower_app;
ALTER FUNCTION public.publication_touch_preset() OWNER TO yhcpower_app;
ALTER FUNCTION public.publication_status() OWNER TO yhcpower_app;
REVOKE ALL ON public.publication_clock FROM PUBLIC;
REVOKE ALL ON FUNCTION public.publication_touch(text[]),public.publication_touch_kind(),public.publication_touch_release(),
 public.publication_touch_absence(),public.publication_touch_preset(),public.publication_status() FROM PUBLIC;
GRANT SELECT ON public.publication_clock TO yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.publication_status() TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000143_publication_clock');
COMMIT;
