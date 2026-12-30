BEGIN;
-- What only single people may read: never in the published files of the map, and nobody has it by a level.
CREATE TABLE public.energy_map_private (
 private_no bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 topic text NOT NULL CHECK(topic IN ('NODE_PRICE','SECTION','TRANSFORMER')),
 entry_key text NOT NULL CHECK(length(entry_key) BETWEEN 1 AND 80),
 region text NOT NULL CHECK(region ~ '^[0-9]{6}$'),
 station_key text CHECK(length(station_key) BETWEEN 1 AND 80),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
 content jsonb NOT NULL,
 source text NOT NULL CHECK(length(source) BETWEEN 1 AND 300), as_of text NOT NULL DEFAULT '',
 changed_at timestamptz NOT NULL DEFAULT now(), changed_by text NOT NULL DEFAULT '',
 UNIQUE(topic,entry_key)
);
CREATE INDEX energy_map_private_province ON public.energy_map_private(left(region,2));
CREATE TABLE public.energy_map_grant (
 user_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id) ON DELETE CASCADE,
 topics text[] NOT NULL CHECK(cardinality(topics)>0 AND topics <@ ARRAY['NODE_PRICE','SECTION','TRANSFORMER']),
 until date, note text NOT NULL DEFAULT '' CHECK(length(note)<=200),
 looks integer NOT NULL DEFAULT 0, looked_at timestamptz,
 changed_at timestamptz NOT NULL DEFAULT now(), changed_by text NOT NULL DEFAULT ''
);
DO $$ DECLARE name text; BEGIN
 FOREACH name IN ARRAY ARRAY['private','grant'] LOOP
  EXECUTE format('ALTER TABLE public.energy_map_%s OWNER TO yhcpower_app',name);
  EXECUTE format('REVOKE ALL ON public.energy_map_%s FROM PUBLIC,yhcpower_runtime',name);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.energy_map_%s TO yhcpower_runtime',name);
 END LOOP;
END $$;
-- The runtime role does not read the accounts themselves; this names only those that have a grant.
CREATE FUNCTION public.energy_map_grant_names() RETURNS TABLE(user_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT u.user_id,u.display_name::text FROM public.product_user_account u JOIN public.energy_map_grant g ON g.user_id=u.user_id
$$;
ALTER FUNCTION public.energy_map_grant_names() OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.energy_map_grant_names() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.energy_map_grant_names() TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000185_energy_map_private');
COMMIT;
