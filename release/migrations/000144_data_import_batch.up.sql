BEGIN;
-- One row per spreadsheet brought into base data: who uploaded it, what it would change, who published it.
CREATE TABLE public.data_import_batch (
 batch_id uuid PRIMARY KEY,
 kind text NOT NULL CHECK(kind ~ '^[a-z][a-z0-9-]{1,63}$'),
 page text NOT NULL CHECK(length(page) BETWEEN 1 AND 64),
 status text NOT NULL CHECK(status IN ('PREVIEW','WAITING','PUBLISHED','WITHDRAWN')),
 uploaded_at timestamptz NOT NULL,
 body jsonb NOT NULL
);
CREATE INDEX data_import_batch_recent ON public.data_import_batch(kind,uploaded_at DESC) WHERE status<>'PREVIEW';
CREATE INDEX data_import_batch_waiting ON public.data_import_batch(page) WHERE status='WAITING';
ALTER TABLE public.data_import_batch OWNER TO yhcpower_app;
REVOKE ALL ON public.data_import_batch FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.data_import_batch TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000144_data_import_batch');
COMMIT;
