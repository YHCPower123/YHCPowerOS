#!/bin/sh
set -eu

# Explicit one-host dev bootstrap. Do not invoke from staging/production compose.
test "${YHCPOWER_ENVIRONMENT:-}" = dev
test "${PGHOST:-}" = postgres
test "${PGDATABASE:-}" = yhcpower_rebuild_dev
test "${PGUSER:-}" = yhcpower_app
test -r /run/secrets/postgres_password

secret_dir=/run/yhcpower-local-delete
umask 077
mkdir -p "$secret_dir"
chown 10001:10001 "$secret_dir"
chmod 0700 "$secret_dir"
if [ ! -s "$secret_dir/db-password" ]; then
  od -An -tx1 -N32 /dev/urandom | tr -d ' \n' > "$secret_dir/db-password"
fi
if [ ! -s "$secret_dir/ui-unlock" ]; then
  od -An -tx1 -N24 /dev/urandom | tr -d ' \n' > "$secret_dir/ui-unlock"
fi
chmod 0400 "$secret_dir/db-password" "$secret_dir/ui-unlock"
chown 10001:10001 "$secret_dir/db-password" "$secret_dir/ui-unlock"

delete_password=$(cat "$secret_dir/db-password")
case "$delete_password" in *[!0-9a-f]*|'') exit 65;; esac
PGPASSWORD=$(cat /run/secrets/postgres_password)
export PGPASSWORD

psql --no-psqlrc --set=ON_ERROR_STOP=1 --quiet <<SQL
BEGIN;
DO \$role\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles
                 WHERE rolname='yhcpower_local_catalog_delete') THEN
    CREATE ROLE yhcpower_local_catalog_delete LOGIN;
  END IF;
END
\$role\$;
ALTER ROLE yhcpower_local_catalog_delete
  WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
  PASSWORD '${delete_password}';
GRANT CONNECT ON DATABASE yhcpower_rebuild_dev TO yhcpower_local_catalog_delete;
GRANT USAGE ON SCHEMA public TO yhcpower_local_catalog_delete;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM yhcpower_local_catalog_delete;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM yhcpower_local_catalog_delete;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM yhcpower_local_catalog_delete;
GRANT EXECUTE ON FUNCTION public.catalog_proxy_v22_delete_preview(uuid)
  TO yhcpower_local_catalog_delete;
GRANT EXECUTE ON FUNCTION public.catalog_delete_proxy_v22_exact(uuid,text,uuid)
  TO yhcpower_local_catalog_delete;
GRANT EXECUTE ON FUNCTION public.catalog_tou_current_delete_preview(uuid)
  TO yhcpower_local_catalog_delete;
GRANT EXECUTE ON FUNCTION public.catalog_delete_tou_current_exact(uuid,text,uuid)
  TO yhcpower_local_catalog_delete;
GRANT EXECUTE ON FUNCTION public.catalog_tou_monthly_stop_preview(uuid,text)
  TO yhcpower_local_catalog_delete;
GRANT EXECUTE ON FUNCTION public.catalog_stop_tou_monthly(uuid,text,text,uuid)
  TO yhcpower_local_catalog_delete;
GRANT EXECUTE ON FUNCTION public.catalog_geo_binding_delete_preview(uuid)
  TO yhcpower_local_catalog_delete;
GRANT EXECUTE ON FUNCTION public.catalog_delete_geo_binding_exact(uuid,text,uuid)
  TO yhcpower_local_catalog_delete;
COMMIT;
SQL
unset delete_password PGPASSWORD
printf '%s\n' 'Local dev deletion role provisioned; credentials were not printed.'
