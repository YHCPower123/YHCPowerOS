BEGIN;

ALTER TABLE public.product_payment_order
    ADD COLUMN oem_bonus_points integer NOT NULL DEFAULT 0
        CHECK (oem_bonus_points >= 0 AND (kind <> 'POINTS' OR oem_bonus_points = 0));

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

INSERT INTO public.schema_migration(version) VALUES ('000120_oem_plan_entitlements');
COMMIT;
