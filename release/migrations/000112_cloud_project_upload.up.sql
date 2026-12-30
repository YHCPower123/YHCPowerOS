BEGIN;

CREATE TABLE public.cloud_project_quota (
    owner_user_id uuid PRIMARY KEY REFERENCES public.product_user_account(user_id),
    project_limit integer NOT NULL CHECK (project_limit >= 0)
);

CREATE TABLE public.cloud_project (
    cloud_project_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id uuid NOT NULL REFERENCES public.product_user_account(user_id),
    local_project_id uuid NOT NULL,
    source text NOT NULL DEFAULT 'DESKTOP' CHECK (source IN ('DESKTOP','H5')),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_user_id, local_project_id)
);

CREATE TABLE public.cloud_project_version (
    cloud_project_version_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    cloud_project_id uuid NOT NULL REFERENCES public.cloud_project(cloud_project_id),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    package_sha256 text NOT NULL CHECK (package_sha256 ~ '^[a-f0-9]{64}$'),
    package_bytes bigint NOT NULL CHECK (package_bytes > 0),
    saved_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (cloud_project_id, version)
);

ALTER TABLE public.cloud_project_quota OWNER TO yhcpower_app;
ALTER TABLE public.cloud_project OWNER TO yhcpower_app;
ALTER TABLE public.cloud_project_version OWNER TO yhcpower_app;
REVOKE ALL ON public.cloud_project_quota, public.cloud_project, public.cloud_project_version FROM PUBLIC, yhcpower_runtime;

CREATE FUNCTION public.cloud_project_upload_state(owner_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object(
        'limit', coalesce((SELECT project_limit FROM public.cloud_project_quota WHERE owner_user_id = owner_id), 100),
        'used', count(*),
        'uploadedProjectIds', coalesce(jsonb_agg(local_project_id ORDER BY local_project_id), '[]'::jsonb),
        'webProjectIds', coalesce(jsonb_agg(local_project_id ORDER BY local_project_id) FILTER (WHERE source='H5'), '[]'::jsonb)
    ) FROM public.cloud_project WHERE owner_user_id = owner_id
$$;

CREATE FUNCTION public.cloud_project_upload_package(owner_id uuid, local_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT jsonb_build_object('sha256',v.package_sha256,'bytes',v.package_bytes)
    FROM public.cloud_project p JOIN public.cloud_project_version v USING(cloud_project_id)
    WHERE p.owner_user_id=owner_id AND p.local_project_id=local_id
    ORDER BY v.version DESC LIMIT 1
$$;

CREATE FUNCTION public.cloud_project_register_upload(owner_id uuid, local_id uuid, digest text, bytes bigint, entry_source text, base_digest text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
    project_id uuid;
    stored_digest text;
    current_version integer;
    project_source text;
    usage jsonb;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('cloud-project:' || owner_id::text, 0));
    SELECT p.cloud_project_id, v.package_sha256, v.version, p.source INTO project_id, stored_digest, current_version, project_source
    FROM public.cloud_project p JOIN public.cloud_project_version v USING(cloud_project_id)
    WHERE p.owner_user_id = owner_id AND p.local_project_id = local_id
    ORDER BY v.version DESC LIMIT 1;
    IF FOUND THEN
        IF stored_digest = digest THEN RETURN public.cloud_project_upload_state(owner_id); END IF;
        IF base_digest IS NULL THEN RAISE EXCEPTION 'CLOUD_PROJECT_ALREADY_UPLOADED'; END IF;
        IF base_digest IS DISTINCT FROM stored_digest OR project_source <> 'H5' OR entry_source <> 'H5' THEN
            RAISE EXCEPTION 'CLOUD_PROJECT_VERSION_CHANGED';
        END IF;
        INSERT INTO public.cloud_project_version(cloud_project_id,version,package_sha256,package_bytes)
        VALUES (project_id,current_version + 1,digest,bytes);
        RETURN public.cloud_project_upload_package(owner_id, local_id);
    END IF;
    IF base_digest IS NOT NULL THEN RAISE EXCEPTION 'CLOUD_PROJECT_VERSION_CHANGED'; END IF;
    usage := public.cloud_project_upload_state(owner_id);
    IF (usage->>'used')::integer >= (usage->>'limit')::integer THEN
        RAISE EXCEPTION 'CLOUD_PROJECT_QUOTA_REACHED';
    END IF;
    INSERT INTO public.cloud_project(owner_user_id,local_project_id,source)
    VALUES (owner_id,local_id,entry_source) RETURNING cloud_project_id INTO project_id;
    INSERT INTO public.cloud_project_version(cloud_project_id,package_sha256,package_bytes)
    VALUES (project_id,digest,bytes);
    RETURN public.cloud_project_upload_state(owner_id);
END
$$;
ALTER FUNCTION public.cloud_project_upload_state(uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.cloud_project_upload_package(uuid,uuid) OWNER TO yhcpower_app;
ALTER FUNCTION public.cloud_project_register_upload(uuid,uuid,text,bigint,text,text) OWNER TO yhcpower_app;
REVOKE ALL ON FUNCTION public.cloud_project_upload_state(uuid), public.cloud_project_register_upload(uuid,uuid,text,bigint,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cloud_project_upload_package(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cloud_project_upload_state(uuid), public.cloud_project_register_upload(uuid,uuid,text,bigint,text,text) TO yhcpower_runtime;
GRANT EXECUTE ON FUNCTION public.cloud_project_upload_package(uuid,uuid) TO yhcpower_runtime;
INSERT INTO public.schema_migration(version) VALUES ('000112_cloud_project_upload') ON CONFLICT DO NOTHING;
COMMIT;
