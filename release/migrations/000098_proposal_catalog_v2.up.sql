BEGIN ISOLATION LEVEL READ COMMITTED;
LOCK TABLE public.proposal_catalog_entry, public.proposal_catalog_release IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000097_proposal_catalog' THEN
        RAISE EXCEPTION 'PROPOSAL_CATALOG_V2_REQUIRES_000097';
    END IF;
END $$;

ALTER TABLE public.proposal_catalog_entry
    DROP CONSTRAINT proposal_catalog_entry_check,
    ADD COLUMN catalog_scope text NOT NULL DEFAULT 'PLATFORM',
    ADD COLUMN owner_account_id uuid REFERENCES public.product_user_account(user_id),
    ADD COLUMN company_id text,
    ADD COLUMN lifecycle text NOT NULL DEFAULT 'DRAFT',
    ADD COLUMN deleted_at timestamptz,
    ADD CONSTRAINT proposal_catalog_entry_identity CHECK (
        (kind = 'templates' AND entry_id IN ('brief-v1', 'detail-v1'))
        OR (kind IN ('templates', 'companies') AND entry_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
    ),
    ADD CONSTRAINT proposal_catalog_entry_ownership CHECK (
        (catalog_scope = 'PLATFORM' AND owner_account_id IS NULL AND company_id IS NULL)
        OR (
            catalog_scope = 'OEM' AND owner_account_id IS NOT NULL
            AND entry_id NOT IN ('brief-v1', 'detail-v1', '6354843f-2e44-4e65-9bf4-8f38a73bf6c7')
            AND (kind = 'companies' AND company_id IS NULL OR kind = 'templates' AND company_id IS NOT NULL)
            AND lifecycle <> 'PUBLISHED'
        )
    ),
    ADD CONSTRAINT proposal_catalog_entry_lifecycle CHECK (
        lifecycle IN ('DRAFT', 'PUBLISHED', 'STOPPED')
        AND (deleted_at IS NULL OR (lifecycle = 'STOPPED' AND draft IS NULL))
    );

UPDATE public.proposal_catalog_entry AS entry SET lifecycle='PUBLISHED'
WHERE EXISTS (SELECT FROM public.proposal_catalog_release AS release
              WHERE (release.country_code, release.kind, release.entry_id)=(entry.country_code, entry.kind, entry.entry_id));

CREATE FUNCTION public.proposal_catalog_has_active_account(account_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT EXISTS(SELECT FROM public.product_user_account WHERE user_id=account_id AND status='ACTIVE');
$$;
ALTER FUNCTION public.proposal_catalog_has_active_account(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.proposal_catalog_has_active_account(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.proposal_catalog_has_active_account(uuid) TO yhcpower_runtime;

GRANT UPDATE (catalog_scope, owner_account_id, company_id, lifecycle, deleted_at)
    ON public.proposal_catalog_entry TO yhcpower_runtime;

-- Preserve previous proposal release rows and drafts. Their built-in variant identities
-- are projected by the new reader without rewriting immutable release content.
INSERT INTO public.proposal_catalog_entry (country_code,kind,entry_id,revision,lifecycle)
VALUES ('CN','companies','6354843f-2e44-4e65-9bf4-8f38a73bf6c7',1,'PUBLISHED');
INSERT INTO public.proposal_catalog_release (country_code,kind,entry_id,version,content)
VALUES ('CN','companies','6354843f-2e44-4e65-9bf4-8f38a73bf6c7',1,jsonb_build_object(
    'name','源和储',
    'introduction','源和储，是面向新能源从业者与新能源企业打造的 AI 新质生产力平台。让 AI 更懂新能源，让每一位新能源人，都能拥有一套属于自己的 新能源 AI 工作系统。',
    'address','广东-深圳-保安区',
    'website','https://www.yhcpower.com',
    'phone','',
    'cases','[]'::jsonb,
    'contacts','[]'::jsonb
));

INSERT INTO public.schema_migration(version) VALUES ('000098_proposal_catalog_v2');
COMMIT;
