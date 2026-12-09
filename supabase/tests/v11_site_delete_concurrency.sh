#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 5432 && "${PGDATABASE:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
psql -X -v ON_ERROR_STOP=1 <<'SQL'
insert into public.organizations(id,name) values('a1500000-0000-4000-8000-000000000001','CI site deletion race');
insert into public.profiles(id,organization_id,name,role,access_template) values
('b1500000-0000-4000-8000-000000000001','a1500000-0000-4000-8000-000000000001','CI boss','boss','owner'),
('b1500000-0000-4000-8000-000000000002','a1500000-0000-4000-8000-000000000001','CI delegate','employee','owner');
select set_config('request.jwt.claim.sub','b1500000-0000-4000-8000-000000000001',false);
insert into public.sites(id,organization_id,name) values
('c1500000-0000-4000-8000-000000000001',public.current_user_org_id(),'CI receipt-first'),
('c1500000-0000-4000-8000-000000000002',public.current_user_org_id(),'CI delete-first'),
('c1500000-0000-4000-8000-000000000003',public.current_user_org_id(),'CI expense-first');
insert into public.cash_receipt_reports(id,organization_id,site_id,site_name,amount,status,reported_by,reported_by_name) values
('d1500000-0000-4000-8000-000000000001',public.current_user_org_id(),'c1500000-0000-4000-8000-000000000001','CI receipt-first',100,'pending_confirm',auth.uid(),'CI boss'),
('d1500000-0000-4000-8000-000000000002',public.current_user_org_id(),'c1500000-0000-4000-8000-000000000002','CI delete-first',200,'pending_confirm',auth.uid(),'CI boss');
insert into public.expense_reports(id,organization_id,site_id,site_name,item,amount,status,reported_by,reported_by_name) values
('e1500000-0000-4000-8000-000000000001',public.current_user_org_id(),'c1500000-0000-4000-8000-000000000003','CI expense-first','CI race',300,'pending_review',auth.uid(),'CI boss');
SQL
race() {
 local first="$1" second="$2" expected="$3"
 PGAPPNAME=site_race_a psql -X -v ON_ERROR_STOP=1 >"$tmp/a" 2>&1 <<SQL &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1500000-0000-4000-8000-000000000001',true);
$first
select pg_sleep(4);
commit;
SQL
 local a=$! ready=false
 for i in $(seq 1 80); do
  if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='site_race_a' and wait_event='PgSleep'") == 1 ]]; then ready=true; break; fi
  sleep .05
 done
 [[ "$ready" == true ]] || { cat "$tmp/a"; wait "$a" || true; return 1; }
 PGAPPNAME=site_race_b psql -X -v ON_ERROR_STOP=1 >"$tmp/b" 2>&1 <<SQL &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1500000-0000-4000-8000-000000000002',true);
$second
commit;
SQL
 local b=$!
 wait "$a" || { cat "$tmp/a"; return 1; }
 if wait "$b"; then echo 'conflicting operation unexpectedly succeeded'; return 1; fi
 grep -Fq "$expected" "$tmp/b" || { cat "$tmp/b"; return 1; }
}
race "select public.review_cash_receipt_atomic('d1500000-0000-4000-8000-000000000001','confirm');" \
 "select public.delete_site_permanently('c1500000-0000-4000-8000-000000000001','CI receipt-first',public.get_site_purge_inventory('c1500000-0000-4000-8000-000000000001'));" 'could not obtain lock'
race "select public.delete_site_permanently('c1500000-0000-4000-8000-000000000002','CI delete-first',public.get_site_purge_inventory('c1500000-0000-4000-8000-000000000002'));" \
 "select public.review_cash_receipt_atomic('d1500000-0000-4000-8000-000000000002','confirm');" '找不到收款'
race "update public.expense_reports set status='confirmed',reviewed_by=auth.uid(),reviewed_at=now() where id='e1500000-0000-4000-8000-000000000001';" \
 "select public.delete_site_permanently('c1500000-0000-4000-8000-000000000003','CI expense-first',public.get_site_purge_inventory('c1500000-0000-4000-8000-000000000003'));" 'could not obtain lock'
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
 if not exists(select 1 from public.cash_receipt_reports where id='d1500000-0000-4000-8000-000000000001' and status='confirmed' and site_id='c1500000-0000-4000-8000-000000000001' and site_sequence_no=1) then raise exception 'receipt-first state corrupted'; end if;
 if not exists(select 1 from public.sites where id='c1500000-0000-4000-8000-000000000001') then raise exception 'confirmed receipt site deleted during race'; end if;
 if exists(select 1 from public.sites where id='c1500000-0000-4000-8000-000000000002') or exists(select 1 from public.cash_receipt_reports where id='d1500000-0000-4000-8000-000000000002') then raise exception 'delete-first data survived'; end if;
 if not exists(select 1 from public.expense_reports where id='e1500000-0000-4000-8000-000000000001' and status='confirmed' and site_id='c1500000-0000-4000-8000-000000000003' and amount=300) then raise exception 'expense-first state corrupted'; end if;
 if not exists(select 1 from public.sites where id='c1500000-0000-4000-8000-000000000003') then raise exception 'confirmed expense site deleted during race'; end if;
 if (select count(*) from public.audit_logs where organization_id='a1500000-0000-4000-8000-000000000001' and action='site.delete')<>1 then raise exception 'incorrect site delete audit'; end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','b1500000-0000-4000-8000-000000000001',false);
select public.delete_site_permanently('c1500000-0000-4000-8000-000000000001','CI receipt-first',public.get_site_purge_inventory('c1500000-0000-4000-8000-000000000001'));
select public.delete_site_permanently('c1500000-0000-4000-8000-000000000003','CI expense-first',public.get_site_purge_inventory('c1500000-0000-4000-8000-000000000003'));
reset role;
do $$ begin
 if exists(select 1 from public.sites where id in ('c1500000-0000-4000-8000-000000000001','c1500000-0000-4000-8000-000000000003'))
 or exists(select 1 from public.cash_receipt_reports where id='d1500000-0000-4000-8000-000000000001')
 or exists(select 1 from public.expense_reports where id='e1500000-0000-4000-8000-000000000001') then raise exception 'fresh confirmed purge failed'; end if;
end $$;
SQL
