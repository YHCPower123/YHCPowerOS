BEGIN;
DROP FUNCTION public.user_message_direct(uuid,text,text,text);
DROP FUNCTION public.customer_collect();
DROP FUNCTION public.customer_sync();
DROP FUNCTION public.customer_usage(uuid);
DROP VIEW public.customer_order;
DROP VIEW public.customer_account;
DROP TABLE public.customer_settings,public.customer_reminder,public.customer_enquiry,public.customer_deal,public.customer_note,public.customer,
 public.product_account_last_used;
ALTER TABLE public.admin_notice_settings DROP COLUMN enquiries;
DELETE FROM public.admin_notice WHERE kind='ENQUIRY';
ALTER TABLE public.admin_notice DROP CONSTRAINT admin_notice_kind_check;
ALTER TABLE public.admin_notice ADD CONSTRAINT admin_notice_kind_check CHECK(kind IN ('DAILY','PAYMENT','WITHDRAWAL','REGISTRATION','SYSTEM','TEST'));
UPDATE public.admin_staff SET roles=array_remove(roles,'CUSTOMERS') WHERE roles<>ARRAY['CUSTOMERS'];
DELETE FROM public.admin_staff WHERE roles=ARRAY['CUSTOMERS'];
ALTER TABLE public.admin_staff DROP CONSTRAINT admin_staff_roles_check;
ALTER TABLE public.admin_staff ADD CONSTRAINT admin_staff_roles_check
 CHECK(cardinality(roles)>0 AND roles <@ ARRAY['DATA','RULES','PRODUCTS','CONTENT','OPERATIONS']);
DELETE FROM public.schema_migration WHERE version='000176_customers';
COMMIT;
