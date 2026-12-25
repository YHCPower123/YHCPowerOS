BEGIN;
CREATE TABLE public.consumption_billing_rule (
    revision integer PRIMARY KEY CHECK (revision > 0),
    prices jsonb NOT NULL CHECK (jsonb_typeof(prices) = 'object'),
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.consumption_billing_rule (revision, prices) VALUES
    (1, '{"cacheHitCnyPerMillion":"0.30","cacheMissCnyPerMillion":"9.00","outputCnyPerMillion":"27.00","multiplier":"2"}');

CREATE TABLE public.consumption_billing_record (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.product_user_account (user_id),
    occurred_at timestamptz NOT NULL,
    rule_revision integer NOT NULL REFERENCES public.consumption_billing_rule (revision),
    delivered boolean NOT NULL,
    detail jsonb NOT NULL CHECK (jsonb_typeof(detail) = 'object')
);
CREATE INDEX consumption_billing_record_account_idx
    ON public.consumption_billing_record (user_id, occurred_at DESC, id DESC);
REVOKE ALL ON public.consumption_billing_rule, public.consumption_billing_record FROM PUBLIC, yhcpower_runtime;
GRANT SELECT, INSERT ON public.consumption_billing_rule, public.consumption_billing_record TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000103_consumption_billing');
COMMIT;
