#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 5432 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL PGOPTIONS
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
psql -X -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO public.organizations(id,name) VALUES
('a2210000-0000-4000-8000-000000000001','CI R2 concurrent A'),
('a2210000-0000-4000-8000-000000000002','CI R2 concurrent B');
INSERT INTO public.profiles(id,organization_id,name,role,access_template) VALUES
('b2210000-0000-4000-8000-000000000001','a2210000-0000-4000-8000-000000000001','CI R2 owner A','boss','owner'),
('b2210000-0000-4000-8000-000000000002','a2210000-0000-4000-8000-000000000001','CI R2 member A','employee','member'),
('b2210000-0000-4000-8000-000000000003','a2210000-0000-4000-8000-000000000002','CI R2 owner B','boss','owner');
SQL
PGAPPNAME=r2_reserve_a psql -X -v ON_ERROR_STOP=1 >"$tmp/a" 2>&1 <<'SQL' &
BEGIN;
SET LOCAL ROLE service_role;
SELECT public.r2_reserve_media('d2210000-0000-4000-8000-000000000001','a2210000-0000-4000-8000-000000000001','b2210000-0000-4000-8000-000000000001',NULL,'receipt',1200000000,'image/jpeg',repeat('a',64));
SELECT pg_sleep(4);
COMMIT;
SQL
a=$!; ready=false
for i in $(seq 1 100); do
  if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='r2_reserve_a' and wait_event='PgSleep'") == 1 ]]; then ready=true; break; fi
  sleep .05
done
[[ "$ready" == true ]] || { cat "$tmp/a"; wait "$a" || true; exit 1; }
PGAPPNAME=r2_reserve_b psql -X -v ON_ERROR_STOP=1 >"$tmp/b" 2>&1 <<'SQL' &
SET ROLE service_role;
SELECT public.r2_reserve_media('d2210000-0000-4000-8000-000000000002','a2210000-0000-4000-8000-000000000001','b2210000-0000-4000-8000-000000000002',NULL,'receipt',1200000000,'image/jpeg',repeat('b',64));
SQL
b=$!; blocked=false
for i in $(seq 1 50); do
  if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='r2_reserve_b' and wait_event_type='Lock'") == 1 ]]; then blocked=true; break; fi
  sleep .05
done
# The other team can use its independent allowance while team A is locked.
psql -X -v ON_ERROR_STOP=1 <<'SQL'
SET statement_timeout='2s';
SET ROLE service_role;
SELECT public.r2_reserve_media('d2210000-0000-4000-8000-000000000003','a2210000-0000-4000-8000-000000000002','b2210000-0000-4000-8000-000000000003',NULL,'receipt',2000000000,'image/jpeg',repeat('c',64));
SQL
wait "$a" || { cat "$tmp/a"; exit 1; }
if wait "$b"; then echo 'quota exceeded during concurrent reservations'; exit 1; fi
grep -Fq '團隊儲存空間不足' "$tmp/b"
[[ "$blocked" == true ]]
psql -X -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
 IF (SELECT sum(byte_size) FROM r2_private.media_objects WHERE organization_id='a2210000-0000-4000-8000-000000000001' AND state<>'released') <> 1200000000
 OR (SELECT sum(byte_size) FROM r2_private.media_objects WHERE organization_id='a2210000-0000-4000-8000-000000000002' AND state<>'released') <> 2000000000
 THEN RAISE EXCEPTION 'concurrent quota accounting mismatch'; END IF;
END $$;
SQL
