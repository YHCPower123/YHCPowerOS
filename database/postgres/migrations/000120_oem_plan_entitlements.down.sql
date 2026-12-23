BEGIN;

CREATE OR REPLACE FUNCTION public.cloud_project_upload_state(owner_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object(
        'limit', coalesce((SELECT project_limit FROM public.cloud_project_quota WHERE owner_user_id = owner_id), 100),
        'used', count(*),
        'uploadedProjectIds', coalesce(jsonb_agg(local_project_id ORDER BY local_project_id), '[]'::jsonb),
        'webProjectIds', coalesce(jsonb_agg(local_project_id ORDER BY local_project_id) FILTER (WHERE source='H5'), '[]'::jsonb)
    ) FROM public.cloud_project WHERE owner_user_id = owner_id
$$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.product_payment_order WHERE oem_bonus_points > 0) THEN
        RAISE EXCEPTION 'Keep OEM order bonus snapshots when rolling back application code';
    END IF;
END
$$;

ALTER TABLE public.product_payment_order DROP COLUMN oem_bonus_points;
DELETE FROM public.schema_migration WHERE version = '000120_oem_plan_entitlements';
COMMIT;
