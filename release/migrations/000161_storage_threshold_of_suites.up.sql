BEGIN;
-- The base data brought over from the previous system has parameter suites published with its storage threshold,
-- while the threshold itself kept the initial value of migration 000064. Suites whose sources do not match are
-- refused, so no project with storage could be calculated. A threshold that somebody has set stays.
UPDATE public.storage_threshold_settings t
SET revision=(s.threshold->>'revision')::bigint, default_ratio=(s.threshold->>'defaultRatio')::numeric, updated_at=now()
FROM (SELECT payload#>'{models,STORAGE,source,threshold}' AS threshold FROM public.coupled_parameter_suite
      WHERE payload#>>'{models,STORAGE,source,threshold,revision}' IS NOT NULL ORDER BY updated_at DESC, release_id LIMIT 1) s
WHERE t.singleton AND t.revision=1 AND t.updated_by IS NULL AND (s.threshold->>'revision')::bigint>1;
INSERT INTO public.schema_migration(version) VALUES('000161_storage_threshold_of_suites');
COMMIT;
