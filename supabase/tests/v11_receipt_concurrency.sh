#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 5432 && "${PGDATABASE:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
psql -X -v ON_ERROR_STOP=1 <<'SQL'
insert into public.organizations(id,name) values('a1200000-0000-4000-8000-000000000001','CI receipt race');
insert into public.profiles(id,organization_id,name,role,access_template) values
('b1200000-0000-4000-8000-000000000001','a1200000-0000-4000-8000-000000000001','CI boss','boss','owner'),
('b1200000-0000-4000-8000-000000000002','a1200000-0000-4000-8000-000000000001','CI manager','employee','owner');
select set_config('request.jwt.claim.sub','b1200000-0000-4000-8000-000000000001',false);
insert into public.sites(id,organization_id,name) values('c1200000-0000-4000-8000-000000000001','a1200000-0000-4000-8000-000000000001','CI receipt site');
insert into public.cash_receipt_reports(id,organization_id,site_id,site_name,amount,status,reported_by,reported_by_name) values
('d1200000-0000-4000-8000-000000000001','a1200000-0000-4000-8000-000000000001','c1200000-0000-4000-8000-000000000001','CI receipt site',100,'pending_confirm','b1200000-0000-4000-8000-000000000001','CI boss'),
('d1200000-0000-4000-8000-000000000002','a1200000-0000-4000-8000-000000000001','c1200000-0000-4000-8000-000000000001','CI receipt site',200,'pending_confirm','b1200000-0000-4000-8000-000000000002','CI manager'),
('d1200000-0000-4000-8000-000000000003','a1200000-0000-4000-8000-000000000001','c1200000-0000-4000-8000-000000000001','CI receipt site',300,'pending_confirm','b1200000-0000-4000-8000-000000000001','CI boss');
SQL
race() {
 local first="$1" second="$2" expected="$3"
 PGAPPNAME=receipt_race_a psql -X -v ON_ERROR_STOP=1 >"$tmp/a" 2>&1 <<SQL &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1200000-0000-4000-8000-000000000001',true);
select public.review_cash_receipt_atomic('$first','confirm');
select pg_sleep(5);
commit;
SQL
 local a=$! ready=false
 for i in $(seq 1 100); do
  if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='receipt_race_a' and wait_event='PgSleep'") == 1 ]]; then ready=true; break; fi
  sleep .05
 done
 [[ "$ready" == true ]] || { cat "$tmp/a"; wait "$a" || true; return 1; }
 PGAPPNAME=receipt_race_b psql -X -v ON_ERROR_STOP=1 >"$tmp/b" 2>&1 <<SQL &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1200000-0000-4000-8000-000000000002',true);
select public.review_cash_receipt_atomic('$second','confirm');
commit;
SQL
 local b=$! blocked=false
 for i in $(seq 1 80); do
  if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='receipt_race_b' and wait_event_type='Lock'") == 1 ]]; then blocked=true; break; fi
  sleep .05
 done
 wait "$a" || { cat "$tmp/a"; return 1; }
 if [[ "$expected" == success ]]; then wait "$b" || { cat "$tmp/b"; return 1; }; else
  if wait "$b"; then echo 'duplicate confirmation succeeded'; return 1; fi
  grep -Fq '收款已處理' "$tmp/b"
 fi
 [[ "$blocked" == true ]]
}
race d1200000-0000-4000-8000-000000000001 d1200000-0000-4000-8000-000000000002 success
race d1200000-0000-4000-8000-000000000003 d1200000-0000-4000-8000-000000000003 failure
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
 if (select count(distinct site_sequence_no) from public.cash_receipt_reports where organization_id='a1200000-0000-4000-8000-000000000001' and status='confirmed') <> 3 then raise exception 'receipt sequence collision'; end if;
 if (select count(*) from public.audit_logs where organization_id='a1200000-0000-4000-8000-000000000001' and action='receipt.confirm') <> 3 then raise exception 'receipt audit mismatch'; end if;
end $$;
SQL
