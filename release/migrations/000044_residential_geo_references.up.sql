BEGIN;
-- Optional GEO month evidence for residential v2. No table, grant or auth41
-- dependency. Keep SQL42's retained payload equality and legacy warnings.
CREATE FUNCTION public.residential_reference_publish_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.residential_tariff%ROWTYPE; refs jsonb; entry jsonb;
  reference_start text; reference_end text; prior_end text; position integer := 0;
  policy_start text; policy_end text; area_start text; area_end text;
  area_facts jsonb; first_area_facts jsonb;
BEGIN
  IF OLD.status<>'DRAFT' OR NEW.status<>'PUBLISHED' OR NEW.schema_version<>'2.0.0' THEN RETURN NEW; END IF;
  SELECT * INTO p FROM public.residential_tariff WHERE release_id=NEW.release_id;
  IF NOT FOUND OR NOT (p.payload ? 'priceAreaReferences') THEN RETURN NEW; END IF;
  refs:=p.payload->'priceAreaReferences';
  IF jsonb_typeof(refs) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'RESIDENTIAL_PRICE_AREA_REFERENCE_INVALID'; END IF;
  IF jsonb_array_length(refs)=0 THEN RAISE EXCEPTION 'RESIDENTIAL_PRICE_AREA_REFERENCE_INVALID'; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(refs) LOOP
    IF jsonb_typeof(entry) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'RESIDENTIAL_PRICE_AREA_REFERENCE_INVALID'; END IF;
    IF (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(entry) key)
      IS DISTINCT FROM ARRAY['fromMonth','priceAreaReleaseId','toMonthExclusive']::text[] THEN
      RAISE EXCEPTION 'RESIDENTIAL_PRICE_AREA_REFERENCE_INVALID';
    END IF;
    IF (jsonb_typeof(entry->'fromMonth')='string' AND entry->>'fromMonth' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
      AND jsonb_typeof(entry->'priceAreaReleaseId')='string'
      AND entry->>'priceAreaReleaseId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND (jsonb_typeof(entry->'toMonthExclusive')='null' OR
        (jsonb_typeof(entry->'toMonthExclusive')='string' AND entry->>'toMonthExclusive' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')))
      IS DISTINCT FROM true THEN RAISE EXCEPTION 'RESIDENTIAL_PRICE_AREA_REFERENCE_INVALID'; END IF;
    reference_start:=entry->>'fromMonth';reference_end:=entry->>'toMonthExclusive';
    IF reference_end IS NOT NULL AND reference_end<=reference_start THEN RAISE EXCEPTION 'RESIDENTIAL_PRICE_AREA_REFERENCE_WINDOW'; END IF;
    IF position=0 THEN
      IF reference_start>p.effective_from OR entry->>'priceAreaReleaseId' IS DISTINCT FROM p.payload->>'priceAreaReleaseId' THEN
        RAISE EXCEPTION 'RESIDENTIAL_PRICE_AREA_REFERENCE_COVERAGE';
      END IF;
    ELSIF prior_end IS DISTINCT FROM reference_start THEN RAISE EXCEPTION 'RESIDENTIAL_PRICE_AREA_REFERENCE_CONTINUITY';
    END IF;
    IF EXISTS(SELECT FROM public.catalog_release area JOIN public.catalog_object o USING(object_id)
      WHERE area.release_id=(entry->>'priceAreaReleaseId')::uuid AND (area.object_id<>p.price_area_object_id
        OR o.category_code<>'PRICE_AREA' OR o.scope_type<>'GLOBAL' OR o.owner_oem_id IS NOT NULL)) THEN
      RAISE EXCEPTION 'RESIDENTIAL_PRICE_AREA_REFERENCE_IDENTITY';
    END IF;
    SELECT coalesce(m.business_month,'0001-01'),least(m.business_end_month,m.stopped_from_month),
      jsonb_build_array(a.price_area_code,a.display_name) INTO area_start,area_end,area_facts
      FROM public.price_area a LEFT JOIN public.catalog_release_business_month m USING(release_id)
      WHERE a.release_id=(entry->>'priceAreaReleaseId')::uuid;
    IF FOUND THEN
      policy_start:=greatest(reference_start,p.effective_from);
      policy_end:=least(reference_end,p.effective_to_exclusive);
      IF (policy_end IS NULL OR policy_start<policy_end) AND
        (policy_start<area_start OR (area_end IS NOT NULL AND (policy_end IS NULL OR policy_end>area_end))) THEN
        RAISE EXCEPTION 'RESIDENTIAL_PRICE_AREA_REFERENCE_WINDOW';
      END IF;
      IF first_area_facts IS NOT NULL AND area_facts IS DISTINCT FROM first_area_facts THEN
        RAISE EXCEPTION 'RESIDENTIAL_PRICE_AREA_REFERENCE_FACTS_CHANGED';
      END IF;
      first_area_facts:=area_facts;
    END IF;
    prior_end:=reference_end;position:=position+1;
  END LOOP;
  IF prior_end IS NOT NULL AND (p.effective_to_exclusive IS NULL OR prior_end<p.effective_to_exclusive) THEN
    RAISE EXCEPTION 'RESIDENTIAL_PRICE_AREA_REFERENCE_COVERAGE';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.residential_reference_publish_guard() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.residential_reference_publish_guard() FROM PUBLIC,yhcpower_runtime;
CREATE TRIGGER residential_reference_publish_guard BEFORE UPDATE OF status ON public.catalog_release
FOR EACH ROW EXECUTE FUNCTION public.residential_reference_publish_guard();
INSERT INTO public.schema_migration(version) VALUES('000044_residential_geo_references');
COMMIT;
