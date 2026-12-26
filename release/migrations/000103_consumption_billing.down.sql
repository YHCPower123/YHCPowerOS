BEGIN;
DROP TABLE public.consumption_billing_record;
DROP TABLE public.consumption_billing_rule;
DELETE FROM public.schema_migration WHERE version = '000103_consumption_billing';
COMMIT;
