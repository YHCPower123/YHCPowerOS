BEGIN ISOLATION LEVEL READ COMMITTED;
LOCK TABLE public.proposal_catalog_entry, public.proposal_catalog_release IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000098_proposal_catalog_v2'
       OR EXISTS (SELECT FROM public.proposal_catalog_entry
                  WHERE catalog_scope <> 'PLATFORM' OR deleted_at IS NOT NULL OR lifecycle = 'STOPPED'
                     OR (kind = 'templates' AND (entry_id NOT IN ('brief-v1','detail-v1') OR draft ? 'variants'))
                     OR (country_code='CN' AND kind='companies' AND entry_id='6354843f-2e44-4e65-9bf4-8f38a73bf6c7'
                         AND (revision <> 1 OR draft IS NOT NULL OR lifecycle <> 'PUBLISHED')))
       OR EXISTS (SELECT FROM public.proposal_catalog_release
                  WHERE (kind = 'templates' AND content ? 'variants')
                     OR (country_code='CN' AND kind='companies' AND entry_id='6354843f-2e44-4e65-9bf4-8f38a73bf6c7'
                         AND (version <> 1 OR published_by IS NOT NULL))) THEN
        RAISE EXCEPTION 'PROPOSAL_CATALOG_V2_ROLLBACK_WOULD_DISCARD_DATA';
    END IF;
END $$;

-- Only the untouched row seeded by 000098 can be removed here.
DELETE FROM public.proposal_catalog_release
WHERE (country_code,kind,entry_id)=('CN','companies','6354843f-2e44-4e65-9bf4-8f38a73bf6c7');
DELETE FROM public.proposal_catalog_entry
WHERE (country_code,kind,entry_id)=('CN','companies','6354843f-2e44-4e65-9bf4-8f38a73bf6c7');
DROP FUNCTION public.proposal_catalog_has_active_account(uuid);
ALTER TABLE public.proposal_catalog_entry
    DROP CONSTRAINT proposal_catalog_entry_identity,
    DROP CONSTRAINT proposal_catalog_entry_ownership,
    DROP CONSTRAINT proposal_catalog_entry_lifecycle,
    DROP COLUMN catalog_scope, DROP COLUMN owner_account_id, DROP COLUMN company_id,
    DROP COLUMN lifecycle, DROP COLUMN deleted_at,
    ADD CONSTRAINT proposal_catalog_entry_check CHECK (
        (kind = 'templates' AND entry_id IN ('brief-v1', 'detail-v1'))
        OR (kind = 'companies' AND entry_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
    );
DELETE FROM public.schema_migration WHERE version='000098_proposal_catalog_v2';
COMMIT;
