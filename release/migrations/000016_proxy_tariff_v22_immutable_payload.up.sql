BEGIN;

-- Catalog release history is immutable only if its typed price rows are too.
-- DRAFT payloads remain editable; a normal PUBLISHED -> INACTIVE release
-- transition does not update these four price tables.
CREATE FUNCTION proxy_tariff_v22_immutable_payload()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_release_id uuid; target_status text;
BEGIN
  target_release_id := CASE WHEN TG_OP='INSERT' THEN NEW.release_id ELSE OLD.release_id END;
  SELECT status INTO target_status FROM catalog_release WHERE release_id=target_release_id;
  IF target_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE';
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') THEN RETURN NEW; END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER proxy_tariff_v22_main_immutable_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON proxy_tariff_v3
  FOR EACH ROW EXECUTE FUNCTION proxy_tariff_v22_immutable_payload();
CREATE TRIGGER proxy_tariff_v22_rate_immutable_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON proxy_tariff_rate_v3
  FOR EACH ROW EXECUTE FUNCTION proxy_tariff_v22_immutable_payload();
CREATE TRIGGER proxy_tariff_v22_component_immutable_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON proxy_tariff_component_v3
  FOR EACH ROW EXECUTE FUNCTION proxy_tariff_v22_immutable_payload();
CREATE TRIGGER proxy_tariff_v22_detail_immutable_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON proxy_tariff_v22_detail
  FOR EACH ROW EXECUTE FUNCTION proxy_tariff_v22_immutable_payload();

INSERT INTO schema_migration(version) VALUES ('000016_proxy_tariff_v22_immutable_payload');
COMMIT;
