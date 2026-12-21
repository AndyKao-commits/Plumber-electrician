#!/usr/bin/env bash
set -euo pipefail
# This is a disposable Supabase CLI test ONLY. No project link, production
# secrets, production migrations or changes to the actual deployment.
[[ "${GITHUB_ACTIONS:-}" == true &&
   "${AUTH_CI_URL:-}" == http://127.0.0.1:54321 &&
   "${DB_URL:-}" == postgresql://postgres:postgres@127.0.0.1:54322/postgres ]] ||
  { echo 'Only the disposable canonical Auth stack may be initialized'; exit 1; }
container=$(docker ps --filter 'name=^/supabase_db_canonical-auth-ci$' --format '{{.ID}}')
[[ "$container" =~ ^[0-9a-f]{12,64}$ ]] || { echo 'Expected isolated CLI database container missing'; exit 1; }
docker port "$container" 5432/tcp | grep -Eq ':54322$'
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL PGOPTIONS
export PGHOST=127.0.0.1 PGPORT=54322 PGUSER=postgres PGPASSWORD=postgres PGDATABASE=postgres
cd "$(dirname "$0")/../.."
db=(psql -X -v ON_ERROR_STOP=1)
# The CLI database uses password authentication even for the local socket.
# This is the fixed disposable stack password checked by the guard above.
managed=(docker exec -i -e PGPASSWORD=postgres --user postgres "$container" psql -X -U supabase_admin -d postgres -v ON_ERROR_STOP=1)
# Guard on actual database contents, not merely the port. Real GoTrue tables
# must exist; never install the mocked auth.sessions catalog in this job.
"${db[@]}" <<'SQL'
DO $$ BEGIN
 IF current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999
 OR to_regclass('auth.users') IS NULL OR to_regclass('auth.sessions') IS NULL
 OR to_regprocedure('auth.jwt()') IS NULL OR EXISTS(SELECT 1 FROM auth.users)
 OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname IN ('public','private','workspace_private','r2_private') AND c.relkind IN ('r','p','v','m','S','f'))
 OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname IN ('public','private','workspace_private','r2_private'))
 THEN RAISE EXCEPTION 'Expected empty PostgreSQL 17 application and real Auth catalog'; END IF;
END $$;
SQL
# Storage API remains excluded from this Auth/API job. Reuse the existing
# empty catalog fixture if the CLI database has not initialized Storage.
if [[ $("${db[@]}" -Atc "SELECT to_regclass('storage.objects') IS NULL AND to_regclass('storage.buckets') IS NULL") == t ]]; then
 "${managed[@]}" < supabase/tests/pg17-storage-fixture.sql
fi
"${managed[@]}" <<'SQL'
CREATE EXTENSION IF NOT EXISTS pg_cron;
GRANT USAGE ON SCHEMA cron TO postgres;
GRANT EXECUTE ON FUNCTION cron.schedule(text,text,text) TO postgres;
GRANT SELECT ON cron.job TO postgres;
SQL
node supabase/tests/assemble-schema-baseline.mjs --emit-app-sql | "${db[@]}"
node supabase/tests/assemble-schema-baseline.mjs --emit-storage-sql | "${managed[@]}"
# Newer migrations only, exactly the same ordered files as Database Check.
cutoff=$(node -p "JSON.parse(require('fs').readFileSync('supabase/schema/inventory.json','utf8')).migration.split('_')[0]")
[[ "$cutoff" =~ ^[0-9]{14}$ ]]
export LC_ALL=C
shopt -s nullglob
last=$cutoff
for file in supabase/migrations/*.sql; do
 version=${file##*/}; version=${version%%_*}
 [[ "$version" =~ ^[0-9]{14}$ && "$version" > "$last" ]]
 "${db[@]}" -f "$file"
 last=$version
done
"${db[@]}" -f supabase/tests/fixtures/canonical_workspace_session_candidate.sql
# PostgREST sees the newly installed RPCs after commit.
"${db[@]}" -c "NOTIFY pgrst, 'reload schema';"
