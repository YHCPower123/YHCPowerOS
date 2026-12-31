BEGIN;
DROP FUNCTION public.fee_sample_remove();
DROP FUNCTION public.fee_site_remove(uuid);
DROP TABLE public.fee_report_state,public.fee_bill,public.fee_entry,public.fee_term,public.fee_contract_site,public.fee_contract,public.fee_party,public.fee_rule;
DELETE FROM public.schema_migration WHERE version='000187_settlement';
COMMIT;
