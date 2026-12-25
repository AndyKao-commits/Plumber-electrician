#!/usr/bin/env bash
set -euo pipefail
# CI only: a fresh disposable source and restore DB in the existing CI container.
# No real user data, project links, uploads, or external secrets.
[[ "${GITHUB_ACTIONS:-}" == true && "${CI_POSTGRES_CONTAINER:-}" =~ ^[0-9a-f]{64}$ ]] || {
  echo 'CI PostgreSQL container required'; exit 1;
}
docker port "$CI_POSTGRES_CONTAINER" 5432/tcp | grep -q ':5432$'
cd "$(dirname "$0")/../.."
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/backups" "$work/bin"
pg=(docker exec -i --user postgres "$CI_POSTGRES_CONTAINER")
"${pg[@]}" createdb -U supabase_admin -T template0 ci_backup_source
"${pg[@]}" createdb -U supabase_admin -T template0 ci_backup_restore
# The archive includes CREATE SCHEMA public. template0 already has an
# empty public schema; remove ONLY that empty schema in the new CI target.
# RESTRICT aborts if anything unexpected depends on it. Never use --clean.
"${pg[@]}" psql -X -U supabase_admin -d ci_backup_restore -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
 IF current_database()<>'ci_backup_restore'
 OR EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace)
 OR EXISTS(SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace)
 THEN RAISE EXCEPTION 'Expected empty disposable restore target'; END IF;
END $$;
DROP SCHEMA public RESTRICT;
SQL
"${pg[@]}" psql -X -U supabase_admin -d ci_backup_source -v ON_ERROR_STOP=1 <<'SQL'
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE SCHEMA private;
CREATE SCHEMA workspace_private;
CREATE SCHEMA r2_private;
CREATE SCHEMA supabase_migrations;
-- Template public has initial ACLs tied to pg_database_owner; the
-- application uses explicit role grants. Make the canary source explicit
-- too, so pg_dump must preserve that grant rather than relying on defaults.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO authenticated;
CREATE TABLE public.team(id integer PRIMARY KEY);
INSERT INTO public.team VALUES (1),(2);
CREATE TABLE auth.users(id integer PRIMARY KEY, encrypted_password text NOT NULL);
INSERT INTO auth.users VALUES(7,'synthetic-hash-not-a-password');
CREATE TABLE public.wages(id integer PRIMARY KEY, team_id integer REFERENCES public.team(id), amount int);
INSERT INTO public.wages VALUES (1,1,2000),(2,2,3000);
ALTER TABLE public.wages ENABLE ROW LEVEL SECURITY;
CREATE POLICY team_one ON public.wages FOR SELECT TO authenticated USING(team_id=1);
GRANT SELECT ON public.wages TO authenticated;
CREATE TABLE private.history(id int PRIMARY KEY, data text);
INSERT INTO private.history VALUES(1,'history');
CREATE TABLE workspace_private.membership(user_id int REFERENCES auth.users(id), team_id int REFERENCES public.team(id));
INSERT INTO workspace_private.membership VALUES(7,1);
CREATE TABLE r2_private.objects(id int PRIMARY KEY, object_key text, byte_size int);
INSERT INTO r2_private.objects VALUES(1,'synthetic/object',100);
CREATE TABLE storage.objects(id int PRIMARY KEY, name text);
INSERT INTO storage.objects VALUES(1,'synthetic/cover');
CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY);
INSERT INTO supabase_migrations.schema_migrations VALUES('20261201000000');
SET ROLE authenticated;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.wages)<>1 OR (SELECT sum(amount) FROM public.wages)<>2000
 THEN RAISE EXCEPTION 'Source ACL or policy not as expected'; END IF;
END $$;
RESET ROLE;
SQL
# Use the exact PG17 binary from the isolated service instead of relying on
# the Ubuntu runner's installed major. The wrapper is local to this CI test.
cat > "$work/bin/pg_dump" <<'WRAPPER'
#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGDATABASE:-}" == ci_backup_source ]]
# pg_dump recognizes --version only as the first command-line argument.
if [[ "$#" == 1 && "$1" == --version ]]; then
  exec docker exec -i --user postgres "$CI_POSTGRES_CONTAINER" pg_dump --version
fi
exec docker exec -i --user postgres -e PGOPTIONS='-c default_transaction_read_only=on' "$CI_POSTGRES_CONTAINER" pg_dump -U supabase_admin -d ci_backup_source "$@"
WRAPPER
chmod 700 "$work/bin/pg_dump"
export PATH="$work/bin:$PATH"
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=supabase_admin PGDATABASE=ci_backup_source
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$work/key.pem" -out "$work/cert.pem" -subj /CN=CI-backup-canary -days 1 >/dev/null 2>&1
fingerprint=$(openssl x509 -in "$work/cert.pem" -outform DER | sha256sum | cut -d' ' -f1)
args=(--recipient-cert "$work/cert.pem" --recipient-sha256 "$fingerprint")
backup=$(python3 scripts/backup-database.py create --directory "$work/backups" "${args[@]}")
python3 scripts/backup-database.py verify --backup "$backup" --private-key "$work/key.pem" "${args[@]}"
# After full authenticated decryption, restore directly into the distinct,
# ephemeral target. Never use a production connection in this test.
openssl cms -decrypt -binary -inform DER -in "$backup/database.pgdump.cms" -recip "$work/cert.pem" -inkey "$work/key.pem" > "$work/verified.pgdump"
"${pg[@]}" pg_restore --exit-on-error --single-transaction -U supabase_admin -d ci_backup_restore < "$work/verified.pgdump"
"${pg[@]}" psql -X -U supabase_admin -d ci_backup_restore -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
 IF (SELECT count(*) FROM public.team)<>2
 OR (SELECT sum(amount) FROM public.wages)<>5000
 OR (SELECT encrypted_password FROM auth.users WHERE id=7) IS DISTINCT FROM 'synthetic-hash-not-a-password'
 OR (SELECT team_id FROM workspace_private.membership WHERE user_id=7) IS DISTINCT FROM 1
 OR (SELECT object_key FROM r2_private.objects WHERE id=1) IS DISTINCT FROM 'synthetic/object'
 OR (SELECT byte_size FROM r2_private.objects WHERE id=1) IS DISTINCT FROM 100
 OR (SELECT name FROM storage.objects WHERE id=1) IS DISTINCT FROM 'synthetic/cover'
 OR (SELECT data FROM private.history WHERE id=1) IS DISTINCT FROM 'history'
 OR NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261201000000')
 OR NOT has_schema_privilege('authenticated','public','USAGE')
 OR has_schema_privilege('anon','public','USAGE')
 THEN RAISE EXCEPTION 'Restored data mismatch'; END IF;
END $$;
SET ROLE authenticated;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.wages)<>1 OR (SELECT sum(amount) FROM public.wages)<>2000
 THEN RAISE EXCEPTION 'Restored ACL or policy mismatch'; END IF;
END $$;
RESET ROLE;
SQL
# Failure cases: wrong recipient fingerprint, truncation, rehashed tampering.
if python3 scripts/backup-database.py create --directory "$work/backups" --recipient-cert "$work/cert.pem" --recipient-sha256 "$(printf '%064d' 0)"; then
  echo 'wrong certificate was accepted'; exit 1
fi
cp -a "$backup" "$work/tampered"
python3 - "$work/tampered" <<'PY'
import hashlib, json, pathlib, sys
p = pathlib.Path(sys.argv[1])
a = p / "database.pgdump.cms"
data = bytearray(a.read_bytes()); data[len(data)//2] ^= 1
a.write_bytes(data)
m = p / "manifest.json"
v = json.loads(m.read_text()); v["encrypted_sha256"] = hashlib.sha256(data).hexdigest()
m.write_text(json.dumps(v))
PY
if python3 scripts/backup-database.py verify --backup "$work/tampered" --private-key "$work/key.pem" "${args[@]}"; then
  echo 'tampering with recomputed manifest was accepted'; exit 1
fi
truncate -s -10 "$work/tampered/database.pgdump.cms"
if python3 scripts/backup-database.py verify --backup "$work/tampered" --private-key "$work/key.pem" "${args[@]}"; then
  echo 'truncated archive was accepted'; exit 1
fi
# The only completed backup is the verified canary; failed operations leave no
# output. Temp data and key are deleted by the trap; no artifact upload.
[[ $(find "$work/backups" -mindepth 1 -maxdepth 1 -type d | wc -l) == 1 ]]
echo 'Encrypted PostgreSQL 17 canary backup/restore and negative cases passed'
