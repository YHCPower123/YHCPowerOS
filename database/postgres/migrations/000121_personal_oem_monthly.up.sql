BEGIN;

ALTER TABLE public.product_payment_order DROP CONSTRAINT product_payment_order_kind_check;
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_kind_check
    CHECK (kind IN ('POINTS', 'PERSONAL', 'TEAM', 'PERSONAL_MONTHLY'));
ALTER TABLE public.product_payment_order ADD CONSTRAINT product_payment_order_monthly_no_bonus
    CHECK (kind <> 'PERSONAL_MONTHLY' OR oem_bonus_points = 0);

ALTER TABLE public.product_oem_entitlement DROP CONSTRAINT product_oem_entitlement_edition_check;
ALTER TABLE public.product_oem_entitlement ADD CONSTRAINT product_oem_entitlement_edition_check
    CHECK (edition IN ('PERSONAL', 'TEAM', 'PERSONAL_MONTHLY'));
ALTER TABLE public.product_oem_entitlement
    ADD COLUMN monthly_started_at timestamptz,
    ADD COLUMN monthly_expires_at timestamptz,
    ADD CONSTRAINT product_oem_entitlement_monthly_period CHECK (
        (edition = 'PERSONAL_MONTHLY' AND monthly_started_at IS NOT NULL AND monthly_expires_at > monthly_started_at
            AND monthly_expires_at IS NOT NULL)
        OR (edition <> 'PERSONAL_MONTHLY' AND monthly_started_at IS NULL AND monthly_expires_at IS NULL)
    );

GRANT UPDATE (monthly_started_at, monthly_expires_at) ON public.product_oem_entitlement TO yhcpower_runtime;

CREATE VIEW public.product_oem_active_entitlement AS
    SELECT organization_id, administrator_id, edition, monthly_expires_at
    FROM public.product_oem_entitlement
    WHERE monthly_expires_at IS NULL OR monthly_expires_at > now();
ALTER VIEW public.product_oem_active_entitlement OWNER TO yhcpower_app;
REVOKE ALL ON public.product_oem_active_entitlement FROM PUBLIC;
GRANT SELECT ON public.product_oem_active_entitlement TO yhcpower_runtime;

CREATE OR REPLACE FUNCTION public.cloud_project_upload_state(owner_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object(
        'limit', coalesce(
            (SELECT project_limit FROM public.cloud_project_quota WHERE owner_user_id = owner_id),
            CASE WHEN EXISTS (
                SELECT 1 FROM public.product_oem_active_entitlement WHERE administrator_id = owner_id
            ) THEN 100 ELSE 10 END
        ),
        'used', count(*),
        'uploadedProjectIds', coalesce(jsonb_agg(local_project_id ORDER BY local_project_id), '[]'::jsonb),
        'webProjectIds', coalesce(jsonb_agg(local_project_id ORDER BY local_project_id) FILTER (WHERE source='H5'), '[]'::jsonb)
    ) FROM public.cloud_project WHERE owner_user_id = owner_id
$$;

INSERT INTO public.schema_migration(version) VALUES ('000121_personal_oem_monthly');
COMMIT;
