BEGIN;
CREATE TABLE public.product_knowledge_export_receipt (
 receipt_id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
 article_id text NOT NULL CHECK (article_id ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,63}$'),
 article_version bigint NOT NULL CHECK (article_version > 0),
 source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'), recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.product_knowledge_export_free_receipt (
 receipt_id uuid PRIMARY KEY REFERENCES public.product_knowledge_export_receipt(receipt_id),
 user_id uuid NOT NULL REFERENCES public.product_user_account(user_id), recorded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.product_knowledge_export_receipt OWNER TO yhcpower_app;
ALTER TABLE public.product_knowledge_export_free_receipt OWNER TO yhcpower_app;
REVOKE ALL ON public.product_knowledge_export_receipt, public.product_knowledge_export_free_receipt FROM PUBLIC;
GRANT SELECT, INSERT ON public.product_knowledge_export_receipt, public.product_knowledge_export_free_receipt TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000134_knowledge_export_receipt');
COMMIT;
