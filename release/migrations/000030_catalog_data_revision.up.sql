BEGIN;

-- This revision tracks committed formal catalog content, not review drafts or
-- the UI cache generation. It is read with the data under one MVCC snapshot.
CREATE TABLE public.catalog_formal_data_revision (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision bigint NOT NULL CHECK (revision >= 1),
  source_updated_at timestamptz NOT NULL
);
INSERT INTO public.catalog_formal_data_revision(singleton, revision, source_updated_at)
VALUES (true, 1, statement_timestamp());

CREATE FUNCTION public.bump_catalog_formal_data_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE formal_changed boolean;
BEGIN
  IF TG_TABLE_NAME = 'catalog_release' THEN
    formal_changed := CASE TG_OP
      WHEN 'INSERT' THEN NEW.status IN ('PUBLISHED', 'INACTIVE')
      WHEN 'DELETE' THEN OLD.status IN ('PUBLISHED', 'INACTIVE')
      ELSE OLD.status IN ('PUBLISHED', 'INACTIVE')
        OR NEW.status IN ('PUBLISHED', 'INACTIVE')
    END;
  ELSE
    -- These relation tables only hold formal mapping, absence and stop facts.
    formal_changed := true;
  END IF;
  IF formal_changed THEN
    UPDATE public.catalog_formal_data_revision
       SET revision = revision + 1, source_updated_at = statement_timestamp()
     WHERE singleton = true;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
ALTER FUNCTION public.bump_catalog_formal_data_revision() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.bump_catalog_formal_data_revision() FROM PUBLIC;

CREATE TRIGGER catalog_formal_data_revision_release
AFTER INSERT OR UPDATE OR DELETE ON public.catalog_release
FOR EACH ROW EXECUTE FUNCTION public.bump_catalog_formal_data_revision();
CREATE TRIGGER catalog_formal_data_revision_tou_source
AFTER INSERT OR UPDATE OR DELETE ON public.tou_price_area_source
FOR EACH ROW EXECUTE FUNCTION public.bump_catalog_formal_data_revision();
CREATE TRIGGER catalog_formal_data_revision_absence
AFTER INSERT OR UPDATE OR DELETE ON public.catalog_current_absence
FOR EACH ROW EXECUTE FUNCTION public.bump_catalog_formal_data_revision();
CREATE TRIGGER catalog_formal_data_revision_tou_stop
AFTER INSERT OR UPDATE OR DELETE ON public.catalog_tou_monthly_stop
FOR EACH ROW EXECUTE FUNCTION public.bump_catalog_formal_data_revision();

ALTER TABLE public.catalog_formal_data_revision OWNER TO yhcpower_app;
REVOKE ALL ON TABLE public.catalog_formal_data_revision FROM PUBLIC;
GRANT SELECT ON TABLE public.catalog_formal_data_revision TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000030_catalog_data_revision');
COMMIT;
