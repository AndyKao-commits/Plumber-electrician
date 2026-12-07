#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 5432 && "${PGDATABASE:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
psql -X -v ON_ERROR_STOP=1 <<'SQL'
insert into public.organizations(id,name) values('a1300000-0000-4000-8000-000000000001','CI payment link race');
insert into public.profiles(id,organization_id,name,role,access_template) values
('b1300000-0000-4000-8000-000000000001','a1300000-0000-4000-8000-000000000001','CI boss','boss','owner'),
('b1300000-0000-4000-8000-000000000002','a1300000-0000-4000-8000-000000000001','CI delegate','employee','owner');
select set_config('request.jwt.claim.sub','b1300000-0000-4000-8000-000000000001',false);
insert into public.sites(id,organization_id,name) values('c1300000-0000-4000-8000-000000000001','a1300000-0000-4000-8000-000000000001','CI site');
insert into public.quotations(id,organization_id,project_id,title,tax_mode,workflow_status,quote_number,created_by)
values('d1300000-0000-4000-8000-000000000001','a1300000-0000-4000-8000-000000000001','c1300000-0000-4000-8000-000000000001','CI quote','exclusive','accepted','CI-LINK',auth.uid());
insert into public.cash_receipt_reports(id,organization_id,site_id,site_name,quotation_id,amount,status,reported_by,reported_by_name)
values
('e1300000-0000-4000-8000-000000000001','a1300000-0000-4000-8000-000000000001','c1300000-0000-4000-8000-000000000001','CI site','d1300000-0000-4000-8000-000000000001',100,'confirmed',auth.uid(),'CI boss'),
('e1300000-0000-4000-8000-000000000002','a1300000-0000-4000-8000-000000000001','c1300000-0000-4000-8000-000000000001','CI site','d1300000-0000-4000-8000-000000000001',100,'confirmed',auth.uid(),'CI boss'),
('e1300000-0000-4000-8000-000000000003','a1300000-0000-4000-8000-000000000001','c1300000-0000-4000-8000-000000000001','CI site','d1300000-0000-4000-8000-000000000001',100,'confirmed',auth.uid(),'CI boss');
insert into public.customer_payments(id,organization_id,quotation_id,payment_number,amount,method,status,created_by)
values('f1300000-0000-4000-8000-000000000001','a1300000-0000-4000-8000-000000000001','d1300000-0000-4000-8000-000000000001','CI-EXISTING',100,'cash','confirmed',auth.uid());
SQL
race() {
 local receipt_a="$1" receipt_b="$2" payment="$3" expected="$4"
 PGAPPNAME=link_race_a psql -X -v ON_ERROR_STOP=1 >"$tmp/a" 2>&1 <<SQL &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1300000-0000-4000-8000-000000000001',true);
select public.link_receipt_payment('$receipt_a',$payment,'cash');
select pg_sleep(4);
commit;
SQL
 local a=$! ready=false
 for i in $(seq 1 80); do
  if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='link_race_a' and wait_event='PgSleep'") == 1 ]]; then ready=true; break; fi
  sleep .05
 done
 [[ "$ready" == true ]] || { cat "$tmp/a"; wait "$a" || true; return 1; }
 PGAPPNAME=link_race_b psql -X -v ON_ERROR_STOP=1 >"$tmp/b" 2>&1 <<SQL &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1300000-0000-4000-8000-000000000002',true);
select public.link_receipt_payment('$receipt_b',$payment,'cash');
commit;
SQL
 local b=$! blocked=false
 for i in $(seq 1 80); do
  if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='link_race_b' and wait_event_type='Lock'") == 1 ]]; then blocked=true; break; fi
  sleep .05
 done
 wait "$a" || { cat "$tmp/a"; return 1; }
 if [[ "$expected" == success ]]; then
  wait "$b" || { cat "$tmp/b"; return 1; }
 else
  if wait "$b"; then echo 'same Payment ID linked twice'; return 1; fi
  grep -Fq '款項已關聯其他回報' "$tmp/b" || { cat "$tmp/b"; return 1; }
 fi
 [[ "$blocked" == true ]] || { cat "$tmp/a" "$tmp/b"; echo 'second connection did not wait on first'; return 1; }
}
race e1300000-0000-4000-8000-000000000001 e1300000-0000-4000-8000-000000000002 "'f1300000-0000-4000-8000-000000000001'" failure
race e1300000-0000-4000-8000-000000000003 e1300000-0000-4000-8000-000000000003 null success
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
 if (select count(*) from public.receipt_payment_links where payment_id='f1300000-0000-4000-8000-000000000001')<>1
 then raise exception 'same payment linked twice'; end if;
 if exists(select 1 from public.receipt_payment_links where receipt_id='e1300000-0000-4000-8000-000000000002')
 then raise exception 'losing receipt linked'; end if;
 if (select count(*) from public.receipt_payment_links where receipt_id='e1300000-0000-4000-8000-000000000003')<>1
 then raise exception 'same receipt linked twice'; end if;
 if (select count(*) from public.customer_payments where payment_number='FIELD-e1300000-0000-4000-8000-000000000003')<>1
 then raise exception 'duplicate payment created'; end if;
 if (select count(*) from public.audit_logs where action='receipt.link_payment' and target_id='e1300000-0000-4000-8000-000000000003')<>1
 then raise exception 'duplicate linking audit'; end if;
end $$;
SQL
