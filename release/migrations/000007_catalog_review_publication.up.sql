BEGIN;

ALTER TABLE catalog_release DROP CONSTRAINT catalog_release_schema_version_check;
ALTER TABLE catalog_release ADD CONSTRAINT catalog_release_schema_version_check CHECK (schema_version IN ('1.0.0','2.0.0'));

DROP TRIGGER tou_plan_publish_guard_trigger ON catalog_release;
CREATE TRIGGER tou_plan_publish_guard_trigger AFTER UPDATE OF status ON catalog_release FOR EACH ROW WHEN (NEW.schema_version='1.0.0') EXECUTE FUNCTION tou_plan_publish_guard();
DROP TRIGGER proxy_tariff_publish_guard_trigger ON catalog_release;
CREATE TRIGGER proxy_tariff_publish_guard_trigger AFTER UPDATE OF status ON catalog_release FOR EACH ROW WHEN (NEW.schema_version='1.0.0') EXECUTE FUNCTION proxy_tariff_publish_guard();

CREATE TABLE tou_plan_v2 (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  region_release_id uuid NOT NULL REFERENCES admin_region(release_id),
  grid_area_release_id uuid NULL REFERENCES grid_area(release_id),
  display_name text NOT NULL CHECK (btrim(display_name) <> ''),
  applicable_cities text[] NOT NULL CHECK (cardinality(applicable_cities) > 0),
  applicable_user_categories text[] NOT NULL CHECK (cardinality(applicable_user_categories) > 0),
  applicable_user_types text[] NOT NULL CHECK (cardinality(applicable_user_types) > 0),
  CHECK (array_position(applicable_cities, '') IS NULL),
  CHECK (array_position(applicable_user_categories, '') IS NULL),
  CHECK (array_position(applicable_user_types, '') IS NULL)
);

CREATE TABLE tou_period_v2 (
  release_id uuid NOT NULL REFERENCES tou_plan_v2(release_id) ON DELETE CASCADE,
  month smallint NOT NULL CHECK (month BETWEEN 1 AND 12),
  day_type_code text NOT NULL CHECK (day_type_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  start_minute smallint NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute smallint NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  tier_code text NOT NULL CHECK (tier_code IN ('SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY')),
  period_order integer NOT NULL CHECK (period_order >= 1),
  PRIMARY KEY (release_id, period_order),
  UNIQUE (release_id, month, day_type_code, start_minute, end_minute),
  CHECK (start_minute < end_minute)
);

CREATE TABLE proxy_tariff_v2 (
  release_id uuid PRIMARY KEY REFERENCES catalog_release(release_id),
  region_release_id uuid NOT NULL REFERENCES admin_region(release_id),
  grid_area_release_id uuid NULL REFERENCES grid_area(release_id),
  city text NULL CHECK (city IS NULL OR btrim(city) <> ''),
  grid_zone text NULL CHECK (grid_zone IS NULL OR btrim(grid_zone) <> ''),
  user_category text NULL CHECK (user_category IS NULL OR btrim(user_category) <> ''),
  user_type text NULL CHECK (user_type IS NULL OR btrim(user_type) <> ''),
  voltage_level text NULL CHECK (voltage_level IS NULL OR btrim(voltage_level) <> ''),
  billing_mode text NULL CHECK (billing_mode IS NULL OR btrim(billing_mode) <> ''),
  capacity_band text NULL CHECK (capacity_band IS NULL OR btrim(capacity_band) <> ''),
  billing_period text NULL CHECK (billing_period IS NULL OR billing_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  tou_plan_release_id uuid NULL REFERENCES tou_plan_v2(release_id),
  currency text NOT NULL CHECK (currency='CNY'),
  energy_unit text NOT NULL CHECK (energy_unit='CNY/kWh'),
  tax_included boolean NOT NULL,
  capacity_price_cny_per_kva_month numeric(18,8) NULL CHECK (capacity_price_cny_per_kva_month >= 0),
  demand_price_cny_per_kw_month numeric(18,8) NULL CHECK (demand_price_cny_per_kw_month >= 0),
  price_component text NULL CHECK (price_component IS NULL OR btrim(price_component) <> ''),
  data_status text NULL CHECK (data_status IS NULL OR btrim(data_status) <> ''),
  source_level text NULL CHECK (source_level IS NULL OR btrim(source_level) <> ''),
  source_name text NULL CHECK (source_name IS NULL OR btrim(source_name) <> ''),
  source_url text NULL CHECK (source_url IS NULL OR btrim(source_url) <> ''),
  publish_date text NULL CHECK (publish_date IS NULL OR btrim(publish_date) <> ''),
  collect_date text NULL CHECK (collect_date IS NULL OR btrim(collect_date) <> '')
);

CREATE TABLE proxy_tariff_rate_v2 (
  release_id uuid NOT NULL REFERENCES proxy_tariff_v2(release_id) ON DELETE CASCADE,
  tier_code text NOT NULL CHECK (tier_code IN ('SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY')),
  energy_price numeric(18,8) NOT NULL CHECK (energy_price >= 0),
  PRIMARY KEY (release_id, tier_code)
);

CREATE TABLE proxy_tariff_component_v2 (
  release_id uuid NOT NULL REFERENCES proxy_tariff_v2(release_id) ON DELETE CASCADE,
  component_code text NOT NULL CHECK (btrim(component_code) <> ''),
  energy_price numeric(18,8) NOT NULL,
  PRIMARY KEY (release_id, component_code)
);

CREATE TABLE catalog_review_publication (
  publication_id uuid PRIMARY KEY,
  candidate_id uuid NOT NULL REFERENCES catalog_import_candidate(candidate_id),
  candidate_revision integer NOT NULL CHECK (candidate_revision > 0),
  draft_revision integer NULL CHECK (draft_revision IS NULL OR draft_revision > 0),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  target_catalog_type text NOT NULL CHECK (target_catalog_type IN ('geo-grid','tou-plans','proxy-tariffs')),
  status text NOT NULL CHECK (status='PUBLISHED'),
  release_count integer NOT NULL CHECK (release_count >= 0),
  validation_sha256 text NOT NULL CHECK (validation_sha256 ~ '^[0-9a-f]{64}$'),
  published_at timestamptz NOT NULL,
  published_by uuid NOT NULL,
  UNIQUE (candidate_id, candidate_revision, draft_revision, source_sha256)
);

CREATE TABLE catalog_review_publication_release (
  publication_id uuid NOT NULL REFERENCES catalog_review_publication(publication_id),
  release_id uuid NOT NULL REFERENCES catalog_release(release_id),
  release_order integer NOT NULL CHECK (release_order >= 1),
  PRIMARY KEY (publication_id, release_id),
  UNIQUE (publication_id, release_order),
  UNIQUE (release_id)
);

CREATE TABLE catalog_review_issue_resolution (
  publication_id uuid NOT NULL REFERENCES catalog_review_publication(publication_id),
  candidate_id uuid NOT NULL REFERENCES catalog_import_candidate(candidate_id),
  candidate_revision integer NOT NULL CHECK (candidate_revision > 0),
  draft_revision integer NULL CHECK (draft_revision IS NULL OR draft_revision > 0),
  blocker_code text NOT NULL CHECK (btrim(blocker_code) <> ''),
  resolution_code text NOT NULL CHECK (resolution_code='ADMIN_ACCEPTED_PARTIAL_PUBLICATION'),
  resolved_at timestamptz NOT NULL,
  resolved_by uuid NOT NULL,
  PRIMARY KEY (publication_id, blocker_code)
);

CREATE FUNCTION catalog_v2_payload_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_release uuid := COALESCE(NEW.release_id, OLD.release_id); current_status text;
BEGIN
  SELECT status INTO current_status FROM catalog_release WHERE release_id=current_release;
  IF current_status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION USING MESSAGE='PUBLISHED_RELEASE_IMMUTABLE'; END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER tou_plan_v2_payload_guard BEFORE INSERT OR UPDATE OR DELETE ON tou_plan_v2 FOR EACH ROW EXECUTE FUNCTION catalog_v2_payload_guard();
CREATE TRIGGER tou_period_v2_payload_guard BEFORE INSERT OR UPDATE OR DELETE ON tou_period_v2 FOR EACH ROW EXECUTE FUNCTION catalog_v2_payload_guard();
CREATE TRIGGER proxy_tariff_v2_payload_guard BEFORE INSERT OR UPDATE OR DELETE ON proxy_tariff_v2 FOR EACH ROW EXECUTE FUNCTION catalog_v2_payload_guard();
CREATE TRIGGER proxy_tariff_rate_v2_payload_guard BEFORE INSERT OR UPDATE OR DELETE ON proxy_tariff_rate_v2 FOR EACH ROW EXECUTE FUNCTION catalog_v2_payload_guard();
CREATE TRIGGER proxy_tariff_component_v2_payload_guard BEFORE INSERT OR UPDATE OR DELETE ON proxy_tariff_component_v2 FOR EACH ROW EXECUTE FUNCTION catalog_v2_payload_guard();

CREATE FUNCTION catalog_review_publication_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION USING MESSAGE='CATALOG_REVIEW_PUBLICATION_APPEND_ONLY'; END;
$$;
CREATE TRIGGER catalog_review_publication_append_only_trigger BEFORE UPDATE OR DELETE ON catalog_review_publication FOR EACH ROW EXECUTE FUNCTION catalog_review_publication_append_only();
CREATE TRIGGER catalog_review_publication_release_append_only_trigger BEFORE UPDATE OR DELETE ON catalog_review_publication_release FOR EACH ROW EXECUTE FUNCTION catalog_review_publication_append_only();
CREATE TRIGGER catalog_review_issue_resolution_append_only_trigger BEFORE UPDATE OR DELETE ON catalog_review_issue_resolution FOR EACH ROW EXECUTE FUNCTION catalog_review_publication_append_only();

CREATE FUNCTION catalog_review_issue_resolution_consistent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE publication catalog_review_publication%ROWTYPE;
BEGIN
  SELECT * INTO publication FROM catalog_review_publication WHERE publication_id=NEW.publication_id;
  IF publication.candidate_id IS DISTINCT FROM NEW.candidate_id
    OR publication.candidate_revision IS DISTINCT FROM NEW.candidate_revision
    OR publication.draft_revision IS DISTINCT FROM NEW.draft_revision
    OR publication.published_at IS DISTINCT FROM NEW.resolved_at
    OR publication.published_by IS DISTINCT FROM NEW.resolved_by
  THEN RAISE EXCEPTION USING MESSAGE='CATALOG_REVIEW_ISSUE_RESOLUTION_MISMATCH'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER catalog_review_issue_resolution_consistency_trigger BEFORE INSERT ON catalog_review_issue_resolution FOR EACH ROW EXECUTE FUNCTION catalog_review_issue_resolution_consistent();

CREATE FUNCTION catalog_v2_publish_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE category text; schema_version text;
BEGIN
  SELECT co.category_code INTO category FROM catalog_object co WHERE co.object_id=NEW.object_id;
  schema_version := NEW.schema_version;
  IF OLD.status <> 'DRAFT' OR NEW.status <> 'PUBLISHED' OR schema_version <> '2.0.0' THEN RETURN NEW; END IF;
  IF category='TOU_PLAN' THEN
    IF NOT EXISTS (SELECT 1 FROM tou_plan_v2 WHERE release_id=NEW.release_id) OR NOT EXISTS (SELECT 1 FROM tou_period_v2 WHERE release_id=NEW.release_id) THEN RAISE EXCEPTION USING MESSAGE='TOU_PLAN_V2_PAYLOAD_REQUIRED'; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM tou_plan_v2 tp
      JOIN catalog_release rr ON rr.release_id=tp.region_release_id AND rr.status='PUBLISHED'
      JOIN catalog_object ro ON ro.object_id=rr.object_id AND ro.category_code='ADMIN_REGION'
      WHERE tp.release_id=NEW.release_id AND ro.scope_type=(SELECT scope_type FROM catalog_object WHERE object_id=NEW.object_id) AND ro.owner_oem_id IS NOT DISTINCT FROM (SELECT owner_oem_id FROM catalog_object WHERE object_id=NEW.object_id)
    ) THEN RAISE EXCEPTION USING MESSAGE='TOU_PLAN_V2_REGION_REFERENCE_INVALID'; END IF;
  ELSIF category='PROXY_TARIFF' THEN
    IF NOT EXISTS (SELECT 1 FROM proxy_tariff_v2 WHERE release_id=NEW.release_id) THEN RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_V2_PAYLOAD_REQUIRED'; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM proxy_tariff_v2 pt
      JOIN catalog_release rr ON rr.release_id=pt.region_release_id AND rr.status='PUBLISHED'
      JOIN catalog_object ro ON ro.object_id=rr.object_id AND ro.category_code='ADMIN_REGION'
      WHERE pt.release_id=NEW.release_id AND ro.scope_type=(SELECT scope_type FROM catalog_object WHERE object_id=NEW.object_id) AND ro.owner_oem_id IS NOT DISTINCT FROM (SELECT owner_oem_id FROM catalog_object WHERE object_id=NEW.object_id)
    ) THEN RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_V2_REGION_REFERENCE_INVALID'; END IF;
    IF EXISTS (
      SELECT 1 FROM proxy_tariff_v2 pt WHERE pt.release_id=NEW.release_id AND pt.grid_area_release_id IS NOT NULL
    ) AND NOT EXISTS (
      SELECT 1 FROM proxy_tariff_v2 pt
      JOIN catalog_release gr ON gr.release_id=pt.grid_area_release_id AND gr.status='PUBLISHED'
      JOIN catalog_object go ON go.object_id=gr.object_id AND go.category_code='GRID_AREA'
      WHERE pt.release_id=NEW.release_id AND go.scope_type=(SELECT scope_type FROM catalog_object WHERE object_id=NEW.object_id) AND go.owner_oem_id IS NOT DISTINCT FROM (SELECT owner_oem_id FROM catalog_object WHERE object_id=NEW.object_id)
    ) THEN RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_V2_GRID_REFERENCE_INVALID'; END IF;
    IF EXISTS (
      SELECT 1 FROM proxy_tariff_v2 pt WHERE pt.release_id=NEW.release_id AND pt.tou_plan_release_id IS NOT NULL
    ) AND NOT EXISTS (
      SELECT 1 FROM proxy_tariff_v2 pt
      JOIN tou_plan_v2 tp ON tp.release_id=pt.tou_plan_release_id AND tp.region_release_id=pt.region_release_id AND tp.grid_area_release_id IS NOT DISTINCT FROM pt.grid_area_release_id
      JOIN catalog_release tr ON tr.release_id=tp.release_id AND tr.status='PUBLISHED'
      JOIN catalog_object top ON top.object_id=tr.object_id AND top.category_code='TOU_PLAN'
      WHERE pt.release_id=NEW.release_id AND top.scope_type=(SELECT scope_type FROM catalog_object WHERE object_id=NEW.object_id) AND top.owner_oem_id IS NOT DISTINCT FROM (SELECT owner_oem_id FROM catalog_object WHERE object_id=NEW.object_id)
    ) THEN RAISE EXCEPTION USING MESSAGE='PROXY_TARIFF_V2_TOU_REFERENCE_INVALID'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER catalog_v2_publish_guard_trigger AFTER UPDATE OF status ON catalog_release FOR EACH ROW EXECUTE FUNCTION catalog_v2_publish_guard();

INSERT INTO schema_migration(version) VALUES ('000007_catalog_review_publication');
COMMIT;
