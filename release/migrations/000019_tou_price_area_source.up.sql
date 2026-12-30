BEGIN;

-- A target price area may use one explicitly assigned, published TOU source.
-- This links areas to the same formal record; it never copies the 12x24 data.
CREATE TABLE public.tou_price_area_source (
  target_price_area_object_id uuid PRIMARY KEY REFERENCES public.catalog_object(object_id) ON DELETE CASCADE,
  source_price_area_object_id uuid NOT NULL REFERENCES public.catalog_object(object_id) ON DELETE CASCADE,
  CONSTRAINT tou_price_area_source_distinct CHECK (target_price_area_object_id <> source_price_area_object_id)
);
CREATE INDEX tou_price_area_source_source_idx ON public.tou_price_area_source(source_price_area_object_id);
INSERT INTO public.schema_migration(version) VALUES ('000019_tou_price_area_source');

COMMIT;
