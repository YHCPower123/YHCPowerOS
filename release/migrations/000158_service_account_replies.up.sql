BEGIN;
-- What the official account answers by itself. Links to the site are added by the program.
CREATE TABLE public.service_account_replies (
    singleton boolean PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
    content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.service_account_replies(content) VALUES (jsonb_build_object(
    'welcome', '欢迎关注源和储。查电价、做新能源项目测算，还可查看效果图、3D 预览与离线运维。',
    'answerEnabled', true,
    'answer', '您好，消息已收到。需要人工帮助，请在电脑上打开源和储，点右下角的“客服”。'));
ALTER TABLE public.service_account_replies OWNER TO yhcpower_app;
REVOKE ALL ON public.service_account_replies FROM PUBLIC, yhcpower_runtime;
GRANT SELECT ON public.service_account_replies TO yhcpower_runtime;
GRANT UPDATE (revision, content, updated_by, updated_at) ON public.service_account_replies TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000158_service_account_replies');
COMMIT;
