BEGIN;

-- A–G/H/Y and sheet traceability not already represented by proxy_tariff_v3.
-- I–M use proxy_tariff_rate_v3, N–X use proxy_tariff_component_v3,
-- Z–AA use the existing demand/capacity columns. These form one logical row.
CREATE TABLE proxy_tariff_v22_detail (
  release_id uuid PRIMARY KEY REFERENCES proxy_tariff_v3(release_id),
  source_price_area_name text NOT NULL CHECK (btrim(source_price_area_name) <> ''),
  province_code text NOT NULL CHECK (province_code ~ '^CN_P_[0-9]{2}$'),
  agency_price_cny_kwh numeric NULL,
  pending_agency_price_text text NULL,
  other_area_month_category_text text NULL,
  workbook_sha256 text NOT NULL CHECK (workbook_sha256 ~ '^[0-9a-f]{64}$'),
  sheet_row integer NOT NULL CHECK (sheet_row >= 2),
  source_locator text NULL,
  CONSTRAINT proxy_tariff_v22_agency_choice_ck CHECK (
    agency_price_cny_kwh IS NULL OR pending_agency_price_text IS NULL
  ),
  CONSTRAINT proxy_tariff_v22_sheet_row_uk UNIQUE (workbook_sha256,sheet_row)
);

CREATE INDEX proxy_tariff_v22_area_month_idx
  ON proxy_tariff_v3(price_area_object_id,billing_period,user_category,user_type,billing_mode,voltage_level);

INSERT INTO schema_migration(version) VALUES ('000014_proxy_tariff_v22_detail');
COMMIT;
