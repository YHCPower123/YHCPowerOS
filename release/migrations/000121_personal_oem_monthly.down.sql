BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.product_payment_order WHERE kind = 'PERSONAL_MONTHLY') THEN
        RAISE EXCEPTION 'OEM_MONTHLY_ROLLBACK_HAS_ORDERS';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.cloud_project_upload_state(owner_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object(
        'limit', coalesce(
            (SELECT project_limit FROM public.cloud_project_quota WHERE owner_user_id = owner_id),
            CASE WHEN EXISTS (
                SELECT 1 FROM public.product_oem_entitlement WHERE administrator_id = owner_id
            ) THEN 100 ELSE 10 END
        ),
        'used', count(*),
        'uploadedProjectIds', coalesce(jsonb_agg(local_project_id ORDER BY local_project_id), '[]'::jsonb),
        'webProjectIds', coalesce(jsonb_agg(local_project_id ORDER BY local_project_id) FILTER (WHERE source='H5'), '[]'::jsonb)
    ) FROM public.cloud_project WHERE owner_user_id = owner_id
$$;

DROP VIEW public.product_oem_active_entitlement;

ALTER TABLE public.product_oem_entitlement DROP CONSTRAINT product_oem_entitlement_monthly_period,
    DROP CONSTRAINT product_oem_entitlement_edition_check, DROP COLUMN monthly_started_at, DROP COLUMN monthly_expires_at;
ALTER TABLE public.product_oem_entitlement ADD CONSTRAINT product_oem_entitlement_edition_check
    CHECK (edition IN ('PERSONAL', 'TEAM'));
ALTER TABLE public.product_payment_order DROP CONSTRAINT product_payment_order_monthly_no_bonus,
    DROP CONSTRAINT product_payment_order_kind_check;
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_kind_check
    CHECK (kind IN ('POINTS', 'PERSONAL', 'TEAM'));

DELETE FROM public.schema_migration WHERE version = '000121_personal_oem_monthly';
COMMIT;
