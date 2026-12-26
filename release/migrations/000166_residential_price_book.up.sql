BEGIN;
-- One residential price per place. After a price is published, its cities are recorded and the
-- records that it replaces are taken out of use. Those rows stay readable as a source.
CREATE FUNCTION public.catalog_settle_residential_price(price_object uuid, regions uuid[], retired uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE selected uuid; owner_object uuid;
BEGIN
  IF regions IS NULL OR retired IS NULL THEN RAISE EXCEPTION 'RESIDENTIAL_PUBLICATION_INVALID'; END IF;
  PERFORM revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE;
  FOREACH selected IN ARRAY retired LOOP
    SELECT cr.object_id INTO owner_object FROM public.catalog_release cr
      JOIN public.catalog_object co USING(object_id) JOIN public.residential_tariff USING(release_id)
      WHERE cr.release_id=selected AND cr.status='PUBLISHED' AND cr.schema_version='2.0.0'
        AND co.category_code='RETAIL_TOU_TARIFF' AND co.scope_type='GLOBAL' AND co.owner_oem_id IS NULL
      FOR UPDATE OF cr;
    IF NOT FOUND THEN RAISE EXCEPTION 'RESIDENTIAL_REPLACEMENT_IDENTITY_MISMATCH'; END IF;
    INSERT INTO public.catalog_retail_tou_delete_ticket(transaction_id,release_id,object_id)
      VALUES(txid_current(),selected,owner_object);
    UPDATE public.catalog_release SET status='INACTIVE' WHERE release_id=selected;
    DELETE FROM public.catalog_retail_tou_delete_ticket WHERE transaction_id=txid_current() AND release_id=selected;
  END LOOP;
  IF price_object IS NULL THEN RETURN; END IF;
  IF cardinality(regions)=0 THEN
    DELETE FROM public.residential_tariff_geo_scope WHERE object_id=price_object;
  ELSE
    INSERT INTO public.residential_tariff_geo_scope(object_id,country_code,region_object_ids,source_group_id,source_record_ids)
      SELECT price_object,t.country_code,regions,'PRICE_BOOK',ARRAY[t.scheme_code]
        FROM public.residential_tariff t JOIN public.catalog_release r USING(release_id)
        WHERE r.object_id=price_object AND r.status='PUBLISHED' LIMIT 1
      ON CONFLICT(object_id) DO UPDATE SET region_object_ids=excluded.region_object_ids,
        excluded_region_object_ids='{}',source_group_id=excluded.source_group_id,source_record_ids=excluded.source_record_ids
      WHERE residential_tariff_geo_scope.region_object_ids IS DISTINCT FROM excluded.region_object_ids
        OR residential_tariff_geo_scope.excluded_region_object_ids<>'{}';
  END IF;
END $$;
ALTER FUNCTION public.catalog_settle_residential_price(uuid,uuid[],uuid[]) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_settle_residential_price(uuid,uuid[],uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_settle_residential_price(uuid,uuid[],uuid[]) TO yhcpower_runtime;
-- A draft that nobody published yet can be thrown away.
CREATE FUNCTION public.catalog_discard_residential_draft(draft uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.catalog_release cr JOIN public.residential_tariff USING(release_id)
    WHERE cr.release_id=draft AND cr.status='DRAFT' AND cr.schema_version='2.0.0' FOR UPDATE OF cr;
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM public.residential_tariff WHERE release_id=draft;
  DELETE FROM public.catalog_release_source WHERE release_id=draft;
  DELETE FROM public.catalog_release WHERE release_id=draft;
  RETURN true;
END $$;
ALTER FUNCTION public.catalog_discard_residential_draft(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.catalog_discard_residential_draft(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_discard_residential_draft(uuid) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000166_residential_price_book');
COMMIT;
