BEGIN;

-- Official WeChat sessions need these fields even when the local simulator is disabled.
ALTER TABLE public.product_user_session
  ADD COLUMN IF NOT EXISTS local_wechat_issued_at timestamptz,
  ADD COLUMN IF NOT EXISTS local_wechat_remember boolean;

DO $session_metadata$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.product_user_session'::regclass
       AND contype = 'c'
       AND regexp_replace(pg_get_expr(conbin, conrelid), '[()[:space:]]', '', 'g')
           = 'local_wechat_issued_atISNULL=local_wechat_rememberISNULL'
  ) THEN
    ALTER TABLE public.product_user_session
      ADD CONSTRAINT product_user_session_wechat_metadata_pair
      CHECK ((local_wechat_issued_at IS NULL) = (local_wechat_remember IS NULL));
  END IF;
END
$session_metadata$;

INSERT INTO public.schema_migration(version)
VALUES ('000107a_product_wechat_session_metadata');

COMMIT;
