BEGIN ISOLATION LEVEL READ COMMITTED;
-- Wait for active writers before checking whether rollback would discard their data.
LOCK TABLE public.proposal_catalog_entry, public.proposal_catalog_release IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF (SELECT max(version) FROM public.schema_migration) IS DISTINCT FROM '000097_proposal_catalog'
       OR EXISTS (SELECT FROM public.proposal_catalog_entry WHERE kind = 'companies' OR revision <> 1 OR draft IS NOT NULL)
       OR EXISTS (SELECT FROM public.proposal_catalog_release WHERE version <> 1 OR published_by IS NOT NULL) THEN
        RAISE EXCEPTION 'PROPOSAL_CATALOG_ROLLBACK_WOULD_DISCARD_DATA';
    END IF;
END $$;
DROP TABLE public.proposal_catalog_release, public.proposal_catalog_entry;
DELETE FROM public.schema_migration WHERE version = '000097_proposal_catalog';
COMMIT;
