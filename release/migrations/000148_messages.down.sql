BEGIN;
DROP FUNCTION public.admin_notice_events(timestamptz),public.user_message_collect(),public.user_message_claim(),
 public.user_message_finish(bigint,text,text),public.user_message_member(text,jsonb),
 public.user_message_broadcast(text,text,text,text),public.user_message_report(bigint,integer);
DROP TABLE public.user_message_project,public.user_message,public.user_message_consent,public.user_message_template,public.user_message_topic,
 public.admin_notice_event,public.admin_notice,public.admin_notice_settings;
ALTER TABLE public.product_mini_member DROP CONSTRAINT product_mini_member_check,
 ALTER COLUMN channels SET DEFAULT '{"alarm":"off","article":"off","reply":"off"}'::jsonb;
UPDATE public.product_mini_member SET channels=channels-'account'-'project';
ALTER TABLE public.product_mini_member ADD CONSTRAINT product_mini_member_check CHECK (jsonb_typeof(channels)='object'
 AND channels ?& ARRAY['alarm','reply','article'] AND channels->>'alarm' IN ('off','mini','service')
 AND channels->>'reply' IN ('off','mini','service') AND channels->>'article' IN ('off','mini','service')
 AND (service_id IS NOT NULL OR NOT (channels @> '{"alarm":"service"}' OR channels @> '{"reply":"service"}' OR channels @> '{"article":"service"}')));
DELETE FROM public.schema_migration WHERE version='000148_messages';
COMMIT;
