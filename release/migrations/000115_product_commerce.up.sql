BEGIN;

CREATE TABLE public.product_payment_order (
    order_id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
    sku text NOT NULL CHECK (length(sku) BETWEEN 1 AND 48),
    kind text NOT NULL CHECK (kind IN ('POINTS', 'PERSONAL', 'TEAM')),
    amount_fen integer NOT NULL CHECK (amount_fen > 0),
    points integer NOT NULL CHECK ((kind = 'POINTS' AND points > 0) OR (kind <> 'POINTS' AND points = 0)),
    state text NOT NULL DEFAULT 'WAITING' CHECK (state IN ('WAITING', 'FULFILLED', 'CLOSED')),
    code_url text,
    transaction_id text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    paid_at timestamptz,
    CHECK ((state = 'FULFILLED') = (transaction_id IS NOT NULL AND paid_at IS NOT NULL))
);
CREATE UNIQUE INDEX product_payment_one_pending ON public.product_payment_order(user_id, sku) WHERE state = 'WAITING';
CREATE INDEX product_payment_by_user ON public.product_payment_order(user_id, created_at DESC);

CREATE TABLE public.product_oem_entitlement (
    organization_id uuid PRIMARY KEY,
    administrator_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
    edition text NOT NULL CHECK (edition IN ('PERSONAL', 'TEAM')),
    order_id uuid NOT NULL UNIQUE REFERENCES public.product_payment_order(order_id),
    UNIQUE (administrator_id, edition)
);

CREATE TABLE public.product_wallet (
    user_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id),
    available_points bigint NOT NULL DEFAULT 0 CHECK (available_points >= 0)
);
CREATE TABLE public.product_wallet_ledger (
    event_id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.product_wallet(user_id),
    delta integer NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    order_id uuid UNIQUE REFERENCES public.product_payment_order(order_id),
    UNIQUE (event_id, user_id),
    CHECK ((order_id IS NOT NULL AND delta > 0) OR (order_id IS NULL AND delta < 0))
);
CREATE INDEX product_wallet_ledger_by_user ON public.product_wallet_ledger(user_id, recorded_at DESC);

CREATE TABLE public.product_wallet_hold (
    receipt_id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.product_wallet(user_id),
    reserved_points integer NOT NULL CHECK (reserved_points > 0),
    expires_at timestamptz NOT NULL,
    released_at timestamptz
);
CREATE INDEX product_wallet_hold_active ON public.product_wallet_hold(user_id, expires_at) WHERE released_at IS NULL;

ALTER TABLE public.product_payment_order OWNER TO yhcpower_app;
ALTER TABLE public.product_oem_entitlement OWNER TO yhcpower_app;
ALTER TABLE public.product_wallet OWNER TO yhcpower_app;
ALTER TABLE public.product_wallet_ledger OWNER TO yhcpower_app;
ALTER TABLE public.product_wallet_hold OWNER TO yhcpower_app;
REVOKE ALL ON public.product_payment_order, public.product_oem_entitlement, public.product_wallet, public.product_wallet_ledger, public.product_wallet_hold FROM PUBLIC;
GRANT SELECT, INSERT ON public.product_payment_order, public.product_oem_entitlement, public.product_wallet,
    public.product_wallet_ledger, public.product_wallet_hold TO yhcpower_runtime;
GRANT UPDATE (state, transaction_id, paid_at, code_url) ON public.product_payment_order TO yhcpower_runtime;
GRANT UPDATE (available_points) ON public.product_wallet TO yhcpower_runtime;
GRANT UPDATE (released_at) ON public.product_wallet_hold TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000115_product_commerce');
COMMIT;
