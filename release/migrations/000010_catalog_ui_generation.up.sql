BEGIN;

CREATE TABLE public.catalog_ui_generation (
  catalog_type text PRIMARY KEY CHECK (catalog_type IN ('geo-grid','tou-plans','proxy-tariffs')),
  generation bigint NOT NULL CHECK (generation >= 1),
  source_updated_at timestamptz NOT NULL
);

INSERT INTO public.catalog_ui_generation(catalog_type,generation,source_updated_at)
VALUES
  ('geo-grid',1,statement_timestamp()),
  ('tou-plans',1,statement_timestamp()),
  ('proxy-tariffs',1,statement_timestamp());

CREATE FUNCTION public.bump_catalog_ui_generation(p_catalog_types text[])
RETURNS TABLE(catalog_type text,generation bigint,source_updated_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE requested_type text;
BEGIN
  IF p_catalog_types IS NULL OR cardinality(p_catalog_types)=0
     OR EXISTS (
       SELECT 1
       FROM pg_catalog.unnest(p_catalog_types) AS value(catalog_type)
       WHERE value.catalog_type IS NULL
          OR value.catalog_type NOT IN ('geo-grid','tou-plans','proxy-tariffs')
     )
  THEN
    RAISE EXCEPTION USING MESSAGE='CATALOG_UI_GENERATION_TYPE_INVALID';
  END IF;

  FOR requested_type IN
    SELECT value.catalog_type
    FROM pg_catalog.unnest(p_catalog_types) AS value(catalog_type)
    GROUP BY value.catalog_type
    ORDER BY min(CASE value.catalog_type
      WHEN 'geo-grid' THEN 1
      WHEN 'tou-plans' THEN 2
      WHEN 'proxy-tariffs' THEN 3
    END)
  LOOP
    PERFORM target.generation
    FROM public.catalog_ui_generation AS target
    WHERE target.catalog_type=requested_type
    FOR UPDATE;

    UPDATE public.catalog_ui_generation AS target
       SET generation=target.generation+1,
           source_updated_at=statement_timestamp()
     WHERE target.catalog_type=requested_type;
  END LOOP;

  RETURN QUERY
    SELECT target.catalog_type,target.generation,target.source_updated_at
    FROM public.catalog_ui_generation AS target
    WHERE target.catalog_type=ANY(p_catalog_types)
    ORDER BY CASE target.catalog_type
      WHEN 'geo-grid' THEN 1
      WHEN 'tou-plans' THEN 2
      WHEN 'proxy-tariffs' THEN 3
    END;
END;
$$;

ALTER FUNCTION public.bump_catalog_ui_generation(text[]) OWNER TO yhcpower_app;
REVOKE ALL ON TABLE public.catalog_ui_generation FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bump_catalog_ui_generation(text[]) FROM PUBLIC;
GRANT SELECT ON TABLE public.catalog_ui_generation TO yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.bump_catalog_ui_generation(text[]) TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000010_catalog_ui_generation');
COMMIT;
