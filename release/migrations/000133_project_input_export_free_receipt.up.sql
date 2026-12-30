BEGIN;

CREATE TABLE public.product_project_input_export_free_receipt (
    receipt_id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
    recorded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.product_project_input_export_free_receipt OWNER TO yhcpower_app;
REVOKE ALL ON public.product_project_input_export_free_receipt FROM PUBLIC;
GRANT SELECT, INSERT ON public.product_project_input_export_free_receipt TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000133_project_input_export_free_receipt');

COMMIT;
