#!/usr/bin/env bash
set -euo pipefail
# Never initialize or modify an existing application database. CI service only.
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 5432 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || { echo 'Only the ephemeral GitHub Actions postgres service is allowed'; exit 1; }
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL PGOPTIONS
cd "$(dirname "$0")/../.."
export PGOPTIONS='-c search_path=public,extensions'
psql -X -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  IF current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999 THEN
    RAISE EXCEPTION 'PostgreSQL 17 required';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname IN ('public','private') AND c.relkind IN ('r','p','v','m','S','f'))
    OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname IN ('public','private'))
    OR EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
      WHERE n.nspname IN ('public','private') AND t.typtype='e') THEN
    RAISE EXCEPTION 'Application schema is not empty; refusing initialization';
  END IF;
  IF to_regclass('auth.users') IS NULL THEN RAISE EXCEPTION 'Missing prerequisite: auth.users'; END IF;
  IF to_regclass('storage.objects') IS NULL THEN RAISE EXCEPTION 'Missing prerequisite: storage.objects'; END IF;
  IF to_regclass('storage.buckets') IS NULL THEN RAISE EXCEPTION 'Missing prerequisite: storage.buckets'; END IF;
  IF to_regprocedure('auth.uid()') IS NULL THEN RAISE EXCEPTION 'Missing prerequisite: auth.uid()'; END IF;
  IF to_regprocedure('storage.foldername(text)') IS NULL THEN RAISE EXCEPTION 'Missing prerequisite: storage.foldername(text)'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='pgcrypto' AND n.nspname='extensions') THEN
    RAISE EXCEPTION 'Missing prerequisite: extensions.pgcrypto';
  END IF;
  IF NOT has_schema_privilege('postgres','public','CREATE') OR NOT has_database_privilege('postgres',current_database(),'CREATE') THEN
    RAISE EXCEPTION 'Application owner lacks schema creation privileges';
  END IF;
  IF NOT has_table_privilege('postgres','auth.users','SELECT') THEN RAISE EXCEPTION 'Application owner cannot read auth.users'; END IF;
  IF NOT has_function_privilege('authenticated','auth.uid()','EXECUTE') THEN RAISE EXCEPTION 'Missing authenticated auth.uid permission'; END IF;
  IF NOT has_function_privilege('authenticated','storage.foldername(text)','EXECUTE') THEN RAISE EXCEPTION 'Missing authenticated storage.foldername permission'; END IF;
  IF EXISTS (SELECT required.name FROM (VALUES ('public'),('file_size_limit'),('allowed_mime_types')) required(name)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema='storage' AND c.table_name='buckets' AND c.column_name=required.name)) THEN
    RAISE EXCEPTION 'Missing Storage bucket configuration columns';
  END IF;
  IF EXISTS (SELECT required.name FROM (VALUES ('id'),('bucket_id'),('name'),('version')) required(name)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema='storage' AND c.table_name='objects' AND c.column_name=required.name)) THEN
    RAISE EXCEPTION 'Missing Storage object catalog columns';
  END IF;
  IF NOT has_table_privilege('postgres','storage.objects','SELECT') OR NOT has_table_privilege('postgres','storage.buckets','SELECT') THEN
    RAISE EXCEPTION 'Application owner cannot read Storage catalog';
  END IF;
  IF EXISTS (SELECT required.name FROM (VALUES ('anon'),('authenticated'),('service_role'),('pg_database_owner'),('supabase_admin')) required(name)
    WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=required.name)) THEN
    RAISE EXCEPTION 'Missing Supabase platform roles';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='storage.objects'::regclass) THEN RAISE EXCEPTION 'Storage object RLS must remain enabled'; END IF;
END $$;
SQL
if [[ "${1:-}" == --preflight ]]; then
  echo 'PG17 application prerequisites passed'
  exit 0
fi
[[ $# == 0 && "${CI_POSTGRES_CONTAINER:-}" =~ ^[0-9a-f]{64}$ ]] || { echo 'Only the guarded CI service can install the baseline'; exit 1; }
node supabase/tests/assemble-schema-baseline.mjs --emit-app-sql | psql -X -v ON_ERROR_STOP=1
# The managed Storage policy owner is not the application postgres role.
node supabase/tests/assemble-schema-baseline.mjs --emit-storage-sql | docker exec -i --user postgres "$CI_POSTGRES_CONTAINER" psql -X -U supabase_admin -d postgres -v ON_ERROR_STOP=1
# Only an isolated runtime regression. Never execute a command captured from production.
psql -X -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='site-photos' AND NOT public
       AND file_size_limit=15728640 AND allowed_mime_types=ARRAY['image/jpeg','image/png','image/webp','image/heic','image/heif']::text[]) THEN
    RAISE EXCEPTION 'Private Storage configuration mismatch';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='storage.objects'::regclass) THEN
    RAISE EXCEPTION 'Storage RLS disabled';
  END IF;
END $$;
SQL
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
psql -X -v ON_ERROR_STOP=1 -A -t -F $'\t' -f supabase/tests/schema-baseline-fingerprint.sql > "$tmp"
node supabase/tests/compare-schema-fingerprints.mjs "$tmp"
