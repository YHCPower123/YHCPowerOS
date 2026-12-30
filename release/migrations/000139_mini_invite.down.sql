BEGIN;
DROP FUNCTION public.product_mini_invited_register(text, jsonb);
DELETE FROM public.schema_migration WHERE version='000139_mini_invite';
COMMIT;
