BEGIN;

CREATE TABLE public.site_visual_consumption_request (
    receipt_id uuid PRIMARY KEY REFERENCES public.product_wallet_hold(receipt_id),
    operation text NOT NULL CHECK (operation IN ('site-recognize', 'site-render')),
    input_sha256 text NOT NULL CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
    result jsonb,
    result_expires_at timestamptz,
    CHECK (result IS NULL OR result_expires_at IS NOT NULL)
);
CREATE INDEX site_visual_result_expiry ON public.site_visual_consumption_request(result_expires_at)
    WHERE result IS NOT NULL;
ALTER TABLE public.site_visual_consumption_request OWNER TO yhcpower_app;
REVOKE ALL ON public.site_visual_consumption_request FROM PUBLIC;
GRANT SELECT, INSERT ON public.site_visual_consumption_request TO yhcpower_runtime;
GRANT UPDATE (result, result_expires_at) ON public.site_visual_consumption_request TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000128_site_visual_consumption');

COMMIT;
