BEGIN;
DROP FUNCTION public.power_ledger_owners();
DROP TABLE public.power_green_use,public.power_carbon_month,public.power_carbon_factor,public.power_bill,public.power_day,public.power_reading,public.power_entry,public.power_key,public.power_right,public.power_meter,
 public.platform_project,public.industry_company;
DROP SEQUENCE public.platform_project_number;
DROP FUNCTION public.power_ledger_fixed();
DELETE FROM public.schema_migration WHERE version='000182_power_ledger';
COMMIT;
