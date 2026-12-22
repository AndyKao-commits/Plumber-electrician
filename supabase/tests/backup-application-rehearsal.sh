#!/usr/bin/env bash
set -euo pipefail
# The fully migrated CI database is the source. The destination is a separate,
# freshly created database in the same disposable PG17 service (shared roles).
[[ "${GITHUB_ACTIONS:-}" == true && "${CI_POSTGRES_CONTAINER:-}" =~ ^[0-9a-f]{64}$ && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 5432 && "${PGDATABASE:-}" == postgres ]] || {
  echo 'Only the disposable CI PostgreSQL 17 service is allowed'; exit 1;
}
docker port "$CI_POSTGRES_CONTAINER" 5432/tcp | grep -q ':5432$'
cd "$(dirname "$0")/../.."
python3 supabase/tests/backup-application-catalog_test.py
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/bin" "$work/backups"
pg=(docker exec -i --user postgres "$CI_POSTGRES_CONTAINER")
sql=("${pg[@]}" psql -X -U supabase_admin -v ON_ERROR_STOP=1)
target=ci_application_restore
# Ledger records here describe only the baseline and migrations replayed in CI.
# Do not mistake this synthetic ledger for the production Migration ledger.
{
  echo 'BEGIN; CREATE SCHEMA IF NOT EXISTS supabase_migrations; CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations(version text PRIMARY KEY);'
  cutoff=$(node -p "JSON.parse(require('fs').readFileSync('supabase/schema/inventory.json','utf8')).migration.split('_')[0]")
  for version in "$cutoff" $(for f in supabase/migrations/*.sql; do basename "$f" | cut -d_ -f1; done); do
    [[ "$version" =~ ^[0-9]{14}$ ]] || exit 1
    printf "INSERT INTO supabase_migrations.schema_migrations(version) VALUES ('%s') ON CONFLICT DO NOTHING;\n" "$version"
  done
  echo 'COMMIT;'
} | "${sql[@]}" -d postgres
# Use the existing populated business fixture's setup, not its rollback-only
# authorization test. Check its expected delimiter to fail if it changes.
fixture=supabase/tests/platform_tenant_boundary_matrix.sql
[[ $(grep -c '^SET LOCAL ROLE authenticated;$' "$fixture") == 1 ]]
{ sed '/^SET LOCAL ROLE authenticated;$/,$d' "$fixture"; cat supabase/tests/backup-application-extra-fixtures.sql; echo 'COMMIT;'; } | "${sql[@]}" -d postgres
# New target, no existing application tables. Do not restore scheduler or
# external service configuration. No provider credentials are available.
# pg_database_owner is an implicit role tied to the *database* owner.
# A schema-scoped dump preserves the public schema owner, not the database
# owner. Provision the same source owner before restoring, rather than
# granting CREATE to individual roles after a failed assertion.
source_owner=$("${sql[@]}" -d postgres -Atc "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()")
case "$source_owner" in
  postgres|supabase_admin) ;;
  *) echo 'Unexpected CI source database owner'; exit 1 ;;
esac
"${pg[@]}" createdb -U supabase_admin -T template0 --owner="$source_owner" "$target"
"${sql[@]}" -d "$target" <<'SQL'
DO $$ BEGIN
 IF current_database()<>'ci_application_restore'
 OR EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace)
 OR EXISTS(SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace)
 OR (SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='public') IS DISTINCT FROM 'pg_database_owner'
 OR NOT EXISTS(SELECT 1 FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a
   WHERE n.nspname='public' AND a.grantee=0 AND a.privilege_type='USAGE' AND NOT a.is_grantable)
 THEN RAISE EXCEPTION 'Expected empty disposable application restore target'; END IF;
END $$;
-- Retain the genuine empty template public schema. pg_dump encodes ACL
-- changes relative to the initial schema's ACL, including PUBLIC USAGE.
CREATE SCHEMA extensions;
SQL
# The archive is intentionally scoped to seven schemas; prepare known platform
# dependencies separately, using exactly the source extension versions.
# Never copy cron schedules, Vault content, or external HTTP configuration.
"${sql[@]}" -d postgres -At <<'SQL' | "${sql[@]}" -d "$target"
SELECT format('CREATE EXTENSION %I WITH SCHEMA extensions VERSION %L;', e.extname,e.extversion)
FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
WHERE n.nspname='extensions' AND e.extname IN ('pgcrypto','uuid-ossp')
ORDER BY e.extname;
SQL
cat > "$work/bin/pg_dump" <<'WRAPPER'
#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${CI_POSTGRES_CONTAINER:-}" =~ ^[0-9a-f]{64}$ && "${PGHOST:-}" == 127.0.0.1 && "${PGDATABASE:-}" == postgres ]]
if [[ "$#" == 1 && "$1" == --version ]]; then
  exec docker exec -i --user postgres "$CI_POSTGRES_CONTAINER" pg_dump --version
fi
exec docker exec -i --user postgres -e PGOPTIONS='-c default_transaction_read_only=on' "$CI_POSTGRES_CONTAINER" pg_dump -U supabase_admin -d postgres "$@"
WRAPPER
chmod 700 "$work/bin/pg_dump"
export PATH="$work/bin:$PATH" PGUSER=supabase_admin
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$work/key.pem" -out "$work/cert.pem" -subj /CN=CI-application-restore -days 1 >/dev/null 2>&1
fingerprint=$(openssl x509 -in "$work/cert.pem" -outform DER | sha256sum | cut -d' ' -f1)
args=(--recipient-cert "$work/cert.pem" --recipient-sha256 "$fingerprint")
backup=$(python3 scripts/backup-database.py create --directory "$work/backups" "${args[@]}")
python3 scripts/backup-database.py verify --backup "$backup" --private-key "$work/key.pem" "${args[@]}"
openssl cms -decrypt -binary -inform DER -in "$backup/database.pgdump.cms" -recip "$work/cert.pem" -inkey "$work/key.pem" > "$work/verified.pgdump"
# Skip ONLY the CREATE SCHEMA entry of the already-present empty template
# public schema. Retain all ACL, COMMENT, object and data entries.
"${pg[@]}" pg_restore --list < "$work/verified.pgdump" > "$work/toc"
python3 supabase/tests/backup-application-catalog.py toc "$work/toc" > "$work/restore.toc"
# pg_restore reads the TOC from a file and the archive from stdin. Keep
# the private TOC inside the disposable container, and remove it on exit.
restore_toc="/tmp/ci-application-$(basename "$work").toc"
trap '"${pg[@]}" rm -f "$restore_toc" || true; rm -rf "$work"' EXIT
"${pg[@]}" sh -c 'umask 077; cat > "$1"' sh "$restore_toc" < "$work/restore.toc"
"${pg[@]}" pg_restore --exit-on-error --single-transaction --use-list="$restore_toc" -U supabase_admin -d "$target" < "$work/verified.pgdump"
# Compare actual data + schema security; don't repair rights in the destination.
# Only the exact observed associativity-only CHECK rendering is canonicalized.
python3 supabase/tests/backup-application-catalog.py fingerprint supabase/tests/schema-baseline-fingerprint.sql > "$work/schema.sql"
for db in postgres "$target"; do
  "${sql[@]}" -d "$db" -At < supabase/tests/backup-application-fingerprint.sql > "$work/$db.rows"
  "${sql[@]}" -d "$db" -At < "$work/schema.sql" > "$work/$db.schema"
done
diff -u "$work/postgres.rows" "$work/$target.rows"
if ! diff -u "$work/postgres.schema" "$work/$target.schema"; then
  # The remaining #646 mismatches are catalog definitions, not row data.
  # Emit only these two non-secret definitions for diagnosis; keep the full
  # fingerprint equality gate (never accept a hash mismatch silently).
  for db in postgres "$target"; do
    echo "Catalog diagnosis: $db"
    "${sql[@]}" -d "$db" -At <<'SQL'
SELECT pg_get_constraintdef(c.oid), c.convalidated,
       pg_get_expr(c.conbin,c.conrelid)
FROM pg_constraint c
WHERE c.conrelid='public.nlp_rules'::regclass AND c.conname='nlp_rules_rule_key_check';
SELECT pg_get_userbyid(n.nspowner),
       coalesce(n.nspacl,acldefault('n',n.nspowner))::text
FROM pg_namespace n WHERE n.nspname='public';
SELECT pg_get_userbyid(e.grantor),
 CASE WHEN e.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(e.grantee) END,
 e.privilege_type,e.is_grantable
FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) e
WHERE n.nspname='public'
ORDER BY 1,2,3,4;
SQL
  done
  exit 1
fi
# Test the original positive/negative controls against restored rows, not
# newly inserted replacements. Roll back all attempted updates on target.
{ echo 'BEGIN;'; sed -n '/^SET LOCAL ROLE authenticated;$/,$p' "$fixture"; } | "${sql[@]}" -d "$target"
echo 'Migrated application database encrypted backup, restore, content and RLS checks passed'
