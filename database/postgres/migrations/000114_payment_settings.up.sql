BEGIN;

CREATE TABLE public.payment_settings (
    revision integer PRIMARY KEY CHECK (revision > 0),
    settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.payment_settings (revision, settings) VALUES
    (1, '{"paymentEnabled":false,"aiDebitEnabled":false,"rechargeTiers":[],"maxAiPoints":null}');

REVOKE ALL ON public.payment_settings FROM PUBLIC, yhcpower_runtime;
GRANT SELECT, INSERT ON public.payment_settings TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000114_payment_settings');
COMMIT;
