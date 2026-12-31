BEGIN;
DROP TABLE public.fee_bill_payment;
DELETE FROM public.schema_migration WHERE version='000189_settlement_scan_pay';
COMMIT;
