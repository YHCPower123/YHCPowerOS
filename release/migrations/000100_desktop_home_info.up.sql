BEGIN ISOLATION LEVEL READ COMMITTED;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000099_platform_contact_settings' THEN
        RAISE EXCEPTION 'DESKTOP_HOME_INFO_REQUIRES_000099';
    END IF;
END $$;

CREATE TABLE public.desktop_home_info (
    singleton boolean PRIMARY KEY DEFAULT TRUE CHECK (singleton=TRUE),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
    theme text NOT NULL CHECK (char_length(btrim(theme)) BETWEEN 1 AND 240),
    cards jsonb NOT NULL CHECK (CASE WHEN jsonb_typeof(cards)='array' THEN jsonb_array_length(cards)=3 ELSE FALSE END),
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.desktop_home_info(theme, cards)
VALUES (
    '**源和储**，让 **AI 更懂新能源**，让每一位新能源人，都能拥有一套属于自己的 **新能源 AI 工作系统**。',
    '[
        {"title":"快速出方案","description":"通过对话整理项目资料，形成可继续完善的项目工作区。"},
        {"title":"专业的新能源行业知识库","description":"围绕光伏、风电、储能、充电桩与柴油发电提供项目知识支持。"},
        {"title":"全自动的自媒体营销","description":"复用项目内容生成营销素材；发布前仍由用户确认。"}
    ]'::jsonb
);
REVOKE ALL ON public.desktop_home_info FROM PUBLIC, yhcpower_runtime;
GRANT SELECT ON public.desktop_home_info TO yhcpower_runtime;
GRANT UPDATE (revision, theme, cards, updated_by, updated_at) ON public.desktop_home_info TO yhcpower_runtime;

INSERT INTO public.schema_migration(version) VALUES ('000100_desktop_home_info');
COMMIT;
