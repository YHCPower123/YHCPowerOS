BEGIN;
CREATE TABLE public.product_oem_brand (
    organization_id uuid PRIMARY KEY REFERENCES public.product_oem_entitlement(organization_id),
    display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
    logo bytea NOT NULL CHECK (octet_length(logo) BETWEEN 45 AND 4194304),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.product_oem_brand OWNER TO yhcpower_app;
REVOKE ALL ON public.product_oem_brand FROM PUBLIC;
GRANT SELECT, INSERT ON public.product_oem_brand TO yhcpower_runtime;
GRANT UPDATE (display_name, logo, updated_at) ON public.product_oem_brand TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000116_product_oem_brand');
COMMIT;
