#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 5432 && "${PGDATABASE:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
psql -X -v ON_ERROR_STOP=1 <<'SQL'
insert into public.organizations(id,name) values
('a1300000-0000-4000-8000-000000000001','CI salary A'),('a1300000-0000-4000-8000-000000000002','CI salary B');
insert into public.profiles(id,organization_id,name,role,access_template) values
('b1300000-0000-4000-8000-000000000001','a1300000-0000-4000-8000-000000000001','CI salary boss','boss','owner'),
('b1300000-0000-4000-8000-000000000002','a1300000-0000-4000-8000-000000000001','CI salary delegate','employee','owner'),
('b1300000-0000-4000-8000-000000000003','a1300000-0000-4000-8000-000000000002','CI salary other','boss','owner');
select set_config('request.jwt.claim.sub','b1300000-0000-4000-8000-000000000001',false);
insert into public.salary_entries(organization_id,user_id,user_name,period_year,period_month,entry_date,category,amount,title,status,created_by) values
('a1300000-0000-4000-8000-000000000001','b1300000-0000-4000-8000-000000000001','CI salary boss',2026,11,'2026-11-01','base',1000,'CI salary','confirmed','b1300000-0000-4000-8000-000000000001');
select set_config('request.jwt.claim.sub','b1300000-0000-4000-8000-000000000003',false);
insert into public.salary_entries(organization_id,user_id,user_name,period_year,period_month,entry_date,category,amount,title,status,created_by) values
('a1300000-0000-4000-8000-000000000002','b1300000-0000-4000-8000-000000000003','CI salary other',2026,11,'2026-11-01','base',2000,'CI salary','confirmed','b1300000-0000-4000-8000-000000000003');
SQL
PGAPPNAME=salary_race_a psql -X -v ON_ERROR_STOP=1 >"$tmp/a" 2>&1 <<'SQL' &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1300000-0000-4000-8000-000000000001',true);
select public.confirm_salary_statement('b1300000-0000-4000-8000-000000000001',2026,11);
select pg_sleep(8);
commit;
SQL
a=$!
ready=false
for i in $(seq 1 100); do
 if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='salary_race_a' and wait_event='PgSleep'") == 1 ]]; then ready=true; break; fi
 sleep .05
done
[[ "$ready" == true ]] || { cat "$tmp/a"; wait "$a" || true; exit 1; }
PGAPPNAME=salary_race_b psql -X -v ON_ERROR_STOP=1 >"$tmp/b" 2>&1 <<'SQL' &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1300000-0000-4000-8000-000000000002',true);
select public.confirm_salary_statement('b1300000-0000-4000-8000-000000000001',2026,11);
commit;
SQL
b=$!
blocked=false
for i in $(seq 1 60); do
 if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='salary_race_b' and wait_event_type='Lock'") == 1 ]]; then blocked=true; break; fi
 sleep .05
done
[[ "$blocked" == true ]]
psql -X -v ON_ERROR_STOP=1 <<'SQL'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1300000-0000-4000-8000-000000000003',true);
set local statement_timeout='2s';
select public.correct_salary_entry_atomic((select id from public.salary_entries where user_id=auth.uid()),2100,null,null,false,'CI concurrent correction',(select updated_at from public.salary_entries where user_id=auth.uid()));
commit;
SQL
if psql -X -v ON_ERROR_STOP=1 >"$tmp/write" 2>&1 <<'SQL'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1300000-0000-4000-8000-000000000001',true);
set local statement_timeout='2s';
select public.correct_salary_entry_atomic((select id from public.salary_entries where user_id=auth.uid()),1100,null,null,false,'CI concurrent correction',(select updated_at from public.salary_entries where user_id=auth.uid()));
commit;
SQL
then echo 'same-period write unexpectedly succeeded'; exit 1; fi
grep -Fq '此成員薪資結算處理中' "$tmp/write"
wait "$a" || { cat "$tmp/a"; exit 1; }
wait "$b" || { cat "$tmp/b"; exit 1; }
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
 if (select count(*) from public.salary_statements where organization_id='a1300000-0000-4000-8000-000000000001')<>1 then raise exception 'duplicate salary version'; end if;
 if (select count(*) from public.audit_logs where organization_id='a1300000-0000-4000-8000-000000000001' and action='salary_statement.confirm')<>1 then raise exception 'duplicate salary audit'; end if;
 if (select amount from public.salary_entries where user_id='b1300000-0000-4000-8000-000000000003')<>2100 then raise exception 'other org write failed'; end if;
end $$;
SQL

# Hold a release transaction; concurrent release is idempotent and payment writes fail fast.
statement_id=$(psql -X -Atc "select id from public.salary_statements where organization_id='a1300000-0000-4000-8000-000000000001'")
PGAPPNAME=salary_release_a psql -X -v ON_ERROR_STOP=1 >"$tmp/release_a" 2>&1 <<SQL &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1300000-0000-4000-8000-000000000001',true);
select public.release_salary_statement('$statement_id');
select pg_sleep(8);
commit;
SQL
a=$!
ready=false
for i in $(seq 1 100); do
 if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='salary_release_a' and wait_event='PgSleep'") == 1 ]]; then ready=true; break; fi
 sleep .05
done
[[ "$ready" == true ]] || { cat "$tmp/release_a"; wait "$a" || true; exit 1; }
PGAPPNAME=salary_release_b psql -X -v ON_ERROR_STOP=1 >"$tmp/release_b" 2>&1 <<SQL &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1300000-0000-4000-8000-000000000002',true);
select public.release_salary_statement('$statement_id');
commit;
SQL
b=$!
blocked=false
for i in $(seq 1 60); do
 if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='salary_release_b' and wait_event_type='Lock'") == 1 ]]; then blocked=true; break; fi
 sleep .05
done
[[ "$blocked" == true ]]
if psql -X -v ON_ERROR_STOP=1 >"$tmp/payment" 2>&1 <<'SQL'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1300000-0000-4000-8000-000000000001',true);
set local statement_timeout='2s';
insert into public.salary_payments(organization_id,employee_id,employee_name,settlement_year,settlement_month,amount,paid_on,created_by)
values(public.current_user_org_id(),auth.uid(),'CI salary boss',2026,11,500,'2026-12-05',auth.uid());
commit;
SQL
then echo 'payment unexpectedly committed during release'; exit 1; fi
grep -Fq '此成員薪資結算處理中' "$tmp/payment"
wait "$a" || { cat "$tmp/release_a"; exit 1; }
wait "$b" || { cat "$tmp/release_b"; exit 1; }
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
 if (select count(*) from public.salary_statements where organization_id='a1300000-0000-4000-8000-000000000001' and status='released')<>1 then raise exception 'release state mismatch'; end if;
 if (select count(*) from public.audit_logs where organization_id='a1300000-0000-4000-8000-000000000001' and action='salary_statement.release')<>1 then raise exception 'duplicate release audit'; end if;
 if exists(select 1 from public.salary_payments where organization_id='a1300000-0000-4000-8000-000000000001') then raise exception 'release created payment'; end if;
end $$;
SQL
