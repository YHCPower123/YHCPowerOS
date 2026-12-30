#!/bin/sh
set -eu

mode="${1:-}"
case "$mode" in
  role-bootstrap|migrate) ;;
  *)
    printf '%s\n' 'usage: bootstrap-runtime-role.sh role-bootstrap|migrate' >&2
    exit 64
    ;;
esac

: "${PGHOST:?PGHOST is required}"
: "${PGDATABASE:?PGDATABASE is required}"
: "${PGUSER:?PGUSER is required}"

owner_secret=/run/secrets/postgres_password
runtime_secret=/run/secrets/postgres_runtime_password

test -r "$owner_secret" || {
  printf '%s\n' 'database owner secret is unavailable' >&2
  exit 66
}

PGPASSWORD="$(cat "$owner_secret")"
export PGPASSWORD

psql_owner() {
  psql --no-psqlrc --set=ON_ERROR_STOP=1 --quiet "$@"
}

protect_migration_ledger() {
  # Table defaults are needed by catalog business tables, but never authorize
  # runtime to change migration history. Also repairs the existing staging ACL.
  psql_owner <<'SQL'
DO $ledger_acl$
BEGIN
  IF to_regclass('public.schema_migration') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.schema_migration FROM PUBLIC, yhcpower_runtime;
    GRANT SELECT ON TABLE public.schema_migration TO yhcpower_runtime;
  END IF;
END
$ledger_acl$;
SQL
}

if [ "$mode" = role-bootstrap ]; then
  test -r "$runtime_secret" || {
    printf '%s\n' 'database runtime secret is unavailable' >&2
    exit 66
  }

  runtime_password="$(cat "$runtime_secret")"
  escaped_runtime_password=$(printf '%s' "$runtime_password" | sed "s/'/''/g")

  psql_owner <<SQL
DO \$bootstrap\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='yhcpower_runtime') THEN
    CREATE ROLE yhcpower_runtime LOGIN;
  END IF;
END
\$bootstrap\$;

ALTER ROLE yhcpower_runtime
  WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
  PASSWORD '${escaped_runtime_password}';
GRANT CONNECT ON DATABASE ${PGDATABASE} TO yhcpower_runtime;
GRANT USAGE ON SCHEMA public TO yhcpower_runtime;
-- Existing object privileges belong to migrations. Never restore revoked
-- privileges with ALL TABLES/SEQUENCES grants during a restart.
ALTER DEFAULT PRIVILEGES FOR ROLE yhcpower_app IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO yhcpower_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE yhcpower_app IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO yhcpower_runtime;
SQL
  unset runtime_password escaped_runtime_password
  protect_migration_ledger
  exit 0
fi

migration_root=/run/yhcpower/migrations
test -d "$migration_root" || {
  printf '%s\n' 'migration directory is unavailable' >&2
  exit 66
}

protect_migration_ledger
for migration_path in "$migration_root"/*.up.sql; do
  test -f "$migration_path" || {
    printf '%s\n' 'no migration files were mounted' >&2
    exit 66
  }

  migration_file=${migration_path##*/}
  migration_version=${migration_file%.up.sql}
  case "$migration_version" in
    000104_local_consumption_settlement|000105_local_wechat_desktop_session)
      case "${YHCPOWER_ACCEPTANCE_PROFILE:-}:${YHCPOWER_STAGING_WECHAT_SIMULATOR:-false}" in
        local:*|local-knowledge:*|staging:true) ;;
        *) continue ;;
      esac
      if [ "$(psql_owner --tuples-only --no-align --command \
        "SELECT to_regnamespace('wechat_acceptance') IS NOT NULL")" = f ]; then
        psql_owner --file "$migration_root/wechat-demo-bootstrap.sql"
      fi
      ;;
  esac
  ledger_exists=$(psql_owner --tuples-only --no-align --command \
    "SELECT to_regclass('public.schema_migration') IS NOT NULL")
  migration_exists=0
  if [ "$ledger_exists" = t ]; then
    migration_exists=$(psql_owner --tuples-only --no-align --command \
      "SELECT count(*) FROM public.schema_migration WHERE version='${migration_version}'")
  fi
  if [ "$migration_exists" = 0 ]; then
    if [ "${YHCPOWER_ACCEPTANCE_PROFILE:-}" = local-knowledge ] && [ "$migration_version" = 000112_cloud_project_upload ]; then
      # This historical migration commits its DDL without a ledger row. Only the
      # new, fresh isolated profile uses this wrapper; never infer/adopt old DDL.
      sed "/^COMMIT;$/i INSERT INTO public.schema_migration(version) VALUES ('000112_cloud_project_upload');" "$migration_path" | psql_owner
    else
      psql_owner --file "$migration_path"
    fi
  fi
  # In particular, migration 000001 creates this table with business defaults.
  # Reapply after future migrations too, before permitting API startup.
  protect_migration_ledger

  applied_count=$(psql_owner --tuples-only --no-align --command \
    "SELECT count(*) FROM public.schema_migration WHERE version='${migration_version}'")
  test "$applied_count" = 1 || {
    printf 'migration %s did not register exactly once\n' "$migration_version" >&2
    exit 70
  }
done
