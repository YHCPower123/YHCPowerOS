BEGIN;

-- Negative effective-time boundary only. No former value, source candidate,
-- tariff amount, TOU period, or copied catalog payload is stored here.
CREATE TABLE public.catalog_current_absence (
  absence_id uuid PRIMARY KEY,
  category_code text NOT NULL CHECK (category_code IN ('TOU_PLAN','PRICE_AREA','REGION_PRICE_AREA_BINDING')),
  scope_type text NOT NULL CHECK (scope_type IN ('GLOBAL','OEM')),
  owner_oem_id uuid NULL,
  business_key jsonb NOT NULL CHECK (jsonb_typeof(business_key)='object'),
  valid_from timestamptz NOT NULL,
  valid_to timestamptz NULL,
  deleted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  deleted_release_id uuid NOT NULL,
  deleted_by uuid NOT NULL,
  CONSTRAINT catalog_current_absence_scope_ck CHECK (
    (scope_type='GLOBAL' AND owner_oem_id IS NULL)
    OR (scope_type='OEM' AND owner_oem_id IS NOT NULL)
  ),
  CONSTRAINT catalog_current_absence_window_ck CHECK (valid_to IS NULL OR valid_to>valid_from),
  CONSTRAINT catalog_current_absence_tou_month_ck CHECK (
    category_code <> 'TOU_PLAN' OR (
      valid_from AT TIME ZONE 'Asia/Shanghai' = date_trunc('month', valid_from AT TIME ZONE 'Asia/Shanghai')
      AND (valid_to IS NULL OR valid_to AT TIME ZONE 'Asia/Shanghai' = date_trunc('month', valid_to AT TIME ZONE 'Asia/Shanghai'))
    )
  )
);
ALTER TABLE public.catalog_current_absence OWNER TO yhcpower_app;
REVOKE ALL ON public.catalog_current_absence FROM PUBLIC,yhcpower_runtime;
GRANT SELECT ON public.catalog_current_absence TO yhcpower_runtime;
GRANT SELECT,INSERT ON public.catalog_current_absence TO yhcpower_catalog_delete_owner;
CREATE INDEX catalog_current_absence_tou_lookup_idx
  ON public.catalog_current_absence(category_code,(business_key->>'sourcePriceAreaObjectId'),valid_from)
  WHERE category_code='TOU_PLAN';

INSERT INTO public.schema_migration(version) VALUES ('000022_catalog_current_absence');
COMMIT;
