BEGIN;
-- No backfill: unmarked historical projects/versions keep their old semantics.
CREATE TABLE public.cloud_temporary_version (
 version_id uuid PRIMARY KEY REFERENCES public.cloud_project_version(cloud_project_version_id),
 owner_user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
 local_project_id uuid NOT NULL, package_sha256 text NOT NULL CHECK(package_sha256 ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','ACKED','EXPIRED')),
 visual_sha256 text CHECK(visual_sha256 ~ '^[a-f0-9]{64}$'),
 receipt_sha256 text CHECK(receipt_sha256 ~ '^[a-f0-9]{64}$'), claimed_at timestamptz,
 cleanup_state text NOT NULL DEFAULT 'RETAINED' CHECK(cleanup_state IN ('RETAINED','SANDBOX_RELEASED')),
 CHECK(expires_at=created_at+interval '360 hours'),
 CHECK((status='ACKED')=(claimed_at IS NOT NULL AND receipt_sha256 IS NOT NULL))
);
CREATE INDEX cloud_temporary_due ON public.cloud_temporary_version(expires_at) WHERE status='ACTIVE';
CREATE TABLE public.cloud_temporary_notice (
 notice_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
 beijing_date date NOT NULL, payload jsonb NOT NULL,
 state text NOT NULL CHECK(state IN ('PREPARED','DISPATCHING','SENT','INAPP','UNKNOWN','FAILED_BEFORE_ACCEPTANCE','CANCELED')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
 channel text NOT NULL DEFAULT 'INAPP' CHECK(channel IN ('INAPP','OFFICIAL_ACCOUNT')),
 sending_app_id text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_user_id,beijing_date)
);
CREATE TABLE public.cloud_temporary_notice_event (
 version_id uuid PRIMARY KEY REFERENCES public.cloud_temporary_version(version_id),
 notice_id uuid NOT NULL REFERENCES public.cloud_temporary_notice(notice_id)
);
CREATE TABLE public.cloud_temporary_notice_day (
 owner_user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
 beijing_date date NOT NULL,notice_id uuid NOT NULL REFERENCES public.cloud_temporary_notice(notice_id),
 PRIMARY KEY(owner_user_id,beijing_date)
);
CREATE TABLE public.cloud_temporary_message_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), enabled boolean NOT NULL DEFAULT false,
 days_before integer NOT NULL DEFAULT 3 CHECK(days_before BETWEEN 1 AND 7),
 sending_app_id text NOT NULL DEFAULT '', template_id text NOT NULL DEFAULT '',
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid
);
INSERT INTO public.cloud_temporary_message_settings(singleton) VALUES(true);
CREATE TABLE public.cloud_temporary_message_audit (
 audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_id uuid,
 action text NOT NULL CHECK(length(action)<=64), notice_id uuid, recorded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.cloud_temporary_version OWNER TO yhcpower_app;
ALTER TABLE public.cloud_temporary_notice OWNER TO yhcpower_app;
ALTER TABLE public.cloud_temporary_notice_event OWNER TO yhcpower_app;
ALTER TABLE public.cloud_temporary_notice_day OWNER TO yhcpower_app;
ALTER TABLE public.cloud_temporary_message_settings OWNER TO yhcpower_app;
ALTER TABLE public.cloud_temporary_message_audit OWNER TO yhcpower_app;
REVOKE ALL ON public.cloud_temporary_version,public.cloud_temporary_notice,public.cloud_temporary_notice_event,public.cloud_temporary_notice_day,public.cloud_temporary_message_settings,public.cloud_temporary_message_audit FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON public.cloud_temporary_version,public.cloud_temporary_notice,public.cloud_temporary_notice_event,public.cloud_temporary_notice_day,public.cloud_temporary_message_settings TO yhcpower_runtime;
GRANT SELECT,INSERT ON public.cloud_temporary_message_audit TO yhcpower_runtime;
GRANT USAGE ON SEQUENCE public.cloud_temporary_message_audit_audit_id_seq TO yhcpower_runtime;

CREATE OR REPLACE FUNCTION public.cloud_project_upload_state(owner_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH visible AS (
  SELECT p.* FROM public.cloud_project p
  JOIN LATERAL(SELECT v.cloud_project_version_id FROM public.cloud_project_version v WHERE v.cloud_project_id=p.cloud_project_id ORDER BY v.version DESC LIMIT 1) latest ON true
  LEFT JOIN public.cloud_temporary_version t ON t.version_id=latest.cloud_project_version_id
  WHERE p.owner_user_id=owner_id AND (t.version_id IS NULL OR t.status='ACTIVE' AND t.expires_at>now())
 ) SELECT jsonb_build_object(
  'limit',coalesce((SELECT project_limit FROM public.cloud_project_quota WHERE owner_user_id=owner_id),
    CASE WHEN EXISTS(SELECT 1 FROM public.product_oem_active_entitlement WHERE administrator_id=owner_id) THEN 100 ELSE 10 END),
  'used',count(*),'uploadedProjectIds',coalesce(jsonb_agg(local_project_id ORDER BY local_project_id),'[]'::jsonb),
  'webProjectIds',coalesce(jsonb_agg(local_project_id ORDER BY local_project_id) FILTER(WHERE source='H5'),'[]'::jsonb)
 ) FROM visible
$$;
CREATE OR REPLACE FUNCTION public.cloud_project_upload_package(owner_id uuid,local_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('sha256',latest.package_sha256,'bytes',latest.package_bytes)
 FROM public.cloud_project p
 JOIN LATERAL(SELECT v.* FROM public.cloud_project_version v WHERE v.cloud_project_id=p.cloud_project_id ORDER BY v.version DESC LIMIT 1) latest ON true
 LEFT JOIN public.cloud_temporary_version t ON t.version_id=latest.cloud_project_version_id
 WHERE p.owner_user_id=owner_id AND p.local_project_id=local_id
 AND (t.version_id IS NULL OR t.status='ACTIVE' AND t.expires_at>now())
$$;

CREATE FUNCTION public.cloud_project_register_temporary_upload(owner_id uuid, local_id uuid, digest text, bytes bigint, base_digest text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE previous_digest text; result jsonb; saved record;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('cloud-project:' || owner_id::text,0));
 SELECT v.package_sha256 INTO previous_digest FROM public.cloud_project p JOIN public.cloud_project_version v USING(cloud_project_id)
 WHERE p.owner_user_id=owner_id AND p.local_project_id=local_id ORDER BY v.version DESC LIMIT 1;
 result:=public.cloud_project_register_upload(owner_id,local_id,digest,bytes,'H5',base_digest);
 -- Identical retries and old packages can never acquire a fresh fifteen-day clock.
 IF previous_digest IS NOT DISTINCT FROM digest THEN RETURN result; END IF;
 SELECT v.cloud_project_version_id,v.saved_at INTO STRICT saved FROM public.cloud_project p JOIN public.cloud_project_version v USING(cloud_project_id)
 WHERE p.owner_user_id=owner_id AND p.local_project_id=local_id AND v.package_sha256=digest ORDER BY v.version DESC LIMIT 1;
 INSERT INTO public.cloud_temporary_version(version_id,owner_user_id,local_project_id,package_sha256,created_at,expires_at)
 VALUES(saved.cloud_project_version_id,owner_id,local_id,digest,saved.saved_at,saved.saved_at+interval '360 hours');
 RETURN result;
END $$;
ALTER FUNCTION public.cloud_project_register_temporary_upload(uuid,uuid,text,bigint,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.cloud_project_register_temporary_upload(uuid,uuid,text,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cloud_project_register_temporary_upload(uuid,uuid,text,bigint,text) TO yhcpower_runtime;
CREATE FUNCTION public.cloud_project_temporary_heads(owner_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.expires_at,t.version_id),'[]'::jsonb)
 FROM public.cloud_project p
 JOIN LATERAL(SELECT v.cloud_project_version_id FROM public.cloud_project_version v WHERE v.cloud_project_id=p.cloud_project_id ORDER BY v.version DESC LIMIT 1) latest ON true
 JOIN public.cloud_temporary_version t ON t.version_id=latest.cloud_project_version_id
 WHERE p.owner_user_id=owner_id AND t.owner_user_id=owner_id AND t.status='ACTIVE' AND t.expires_at>now()
$$;
ALTER FUNCTION public.cloud_project_temporary_heads(uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.cloud_project_temporary_heads(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cloud_project_temporary_heads(uuid) TO yhcpower_runtime;
CREATE FUNCTION public.cloud_project_temporary_head(owner_id uuid,local_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT to_jsonb(t) FROM public.cloud_project p
 JOIN LATERAL(SELECT v.cloud_project_version_id FROM public.cloud_project_version v WHERE v.cloud_project_id=p.cloud_project_id ORDER BY v.version DESC LIMIT 1) latest ON true
 JOIN public.cloud_temporary_version t ON t.version_id=latest.cloud_project_version_id
 WHERE p.owner_user_id=owner_id AND p.local_project_id=local_id AND t.owner_user_id=owner_id
$$;
ALTER FUNCTION public.cloud_project_temporary_head(uuid,uuid) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.cloud_project_temporary_head(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cloud_project_temporary_head(uuid,uuid) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES('000135_temporary_project_relay');
COMMIT;
