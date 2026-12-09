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
END $$;
-- These columns are supplied by the Storage API in hosted Supabase.
-- Match the existing CI-only service fixture, without copying production rows.
ALTER TABLE storage.buckets
  ADD COLUMN IF NOT EXISTS public boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS file_size_limit bigint,
  ADD COLUMN IF NOT EXISTS allowed_mime_types text[];
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
SQL
node supabase/tests/assemble-schema-baseline.mjs --emit-sql | psql -X -v ON_ERROR_STOP=1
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
