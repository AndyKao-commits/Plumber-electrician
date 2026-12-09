#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 5432 && "${PGDATABASE:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
psql -X -v ON_ERROR_STOP=1 <<'SQL'
insert into public.organizations(id,name) values('a1400000-0000-4000-8000-000000000001','CI payment link race');
insert into public.profiles(id,organization_id,name,role,access_template) values
('b1400000-0000-4000-8000-000000000001','a1400000-0000-4000-8000-000000000001','CI boss','boss','owner'),
('b1400000-0000-4000-8000-000000000002','a1400000-0000-4000-8000-000000000001','CI delegate','employee','owner');
select set_config('request.jwt.claim.sub','b1400000-0000-4000-8000-000000000001',false);
insert into public.sites(id,organization_id,name) values('c1400000-0000-4000-8000-000000000001','a1400000-0000-4000-8000-000000000001','CI site');
insert into public.quotations(id,organization_id,project_id,title,tax_mode,workflow_status,quote_number,created_by)
values('d1400000-0000-4000-8000-000000000001','a1400000-0000-4000-8000-000000000001','c1400000-0000-4000-8000-000000000001','CI quote','exclusive','accepted','CI-LINK',auth.uid());
insert into public.cash_receipt_reports(id,organization_id,site_id,site_name,quotation_id,amount,status,reported_by,reported_by_name)
values
('e1400000-0000-4000-8000-000000000001','a1400000-0000-4000-8000-000000000001','c1400000-0000-4000-8000-000000000001','CI site','d1400000-0000-4000-8000-000000000001',100,'confirmed',auth.uid(),'CI boss'),
('e1400000-0000-4000-8000-000000000002','a1400000-0000-4000-8000-000000000001','c1400000-0000-4000-8000-000000000001','CI site','d1400000-0000-4000-8000-000000000001',100,'confirmed',auth.uid(),'CI boss'),
('e1400000-0000-4000-8000-000000000003','a1400000-0000-4000-8000-000000000001','c1400000-0000-4000-8000-000000000001','CI site','d1400000-0000-4000-8000-000000000001',100,'confirmed',auth.uid(),'CI boss');
insert into public.customer_payments(id,organization_id,quotation_id,payment_number,amount,method,status,created_by)
values('f1400000-0000-4000-8000-000000000001','a1400000-0000-4000-8000-000000000001','d1400000-0000-4000-8000-000000000001','CI-EXISTING',100,'cash','confirmed',auth.uid());
SQL
race() {
 local receipt_a="$1" receipt_b="$2" payment="$3" expected="$4"
 PGAPPNAME=link_race_a psql -X -v ON_ERROR_STOP=1 >"$tmp/a" 2>&1 <<SQL &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1400000-0000-4000-8000-000000000001',true);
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
select set_config('request.jwt.claim.sub','b1400000-0000-4000-8000-000000000002',true);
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
race e1400000-0000-4000-8000-000000000001 e1400000-0000-4000-8000-000000000002 "'f1400000-0000-4000-8000-000000000001'" failure
race e1400000-0000-4000-8000-000000000003 e1400000-0000-4000-8000-000000000003 null success
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
 if (select count(*) from public.receipt_payment_links where payment_id='f1400000-0000-4000-8000-000000000001')<>1
 then raise exception 'same payment linked twice'; end if;
 if exists(select 1 from public.receipt_payment_links where receipt_id='e1400000-0000-4000-8000-000000000002')
 then raise exception 'losing receipt linked'; end if;
 if (select count(*) from public.receipt_payment_links where receipt_id='e1400000-0000-4000-8000-000000000003')<>1
 then raise exception 'same receipt linked twice'; end if;
 if (select count(*) from public.customer_payments where payment_number='FIELD-e1400000-0000-4000-8000-000000000003')<>1
 then raise exception 'duplicate payment created'; end if;
 if (select count(*) from public.audit_logs where action='receipt.link_payment' and target_id='e1400000-0000-4000-8000-000000000003')<>1
 then raise exception 'duplicate linking audit'; end if;
end $$;
SQL

# Both existing linked receipts from the identity races are still confirmed.
psql -X -v ON_ERROR_STOP=1 <<'SQL'
select set_config('request.jwt.claim.sub','b1400000-0000-4000-8000-000000000001',false);
insert into public.billing_milestones(id,organization_id,quotation_id,code,title,planned_amount,created_by)
values('a1410000-0000-4000-8000-000000000001',public.current_user_org_id(),'d1400000-0000-4000-8000-000000000001','CI-DEP','CI dependency',100,auth.uid());
insert into public.billing_documents(id,organization_id,quotation_id,milestone_id,document_number,title,status,tax_mode,amount_before_tax,amount_after_tax,created_by)
values('a1420000-0000-4000-8000-000000000001',public.current_user_org_id(),'d1400000-0000-4000-8000-000000000001','a1410000-0000-4000-8000-000000000001','CI-DEP-DOC','CI dependency','issued','zero',100,100,auth.uid());
SQL
dependency_race() {
 local first="$1" second="$2" expected_error="$3"
 PGAPPNAME=dependency_a psql -X -v ON_ERROR_STOP=1 >"$tmp/dep-a" 2>&1 <<SQL &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1400000-0000-4000-8000-000000000001',true);
$first
select pg_sleep(4);
commit;
SQL
 local a=$! ready=false
 for i in $(seq 1 80); do
  if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='dependency_a' and wait_event='PgSleep'") == 1 ]]; then ready=true; break; fi
  sleep .05
 done
 [[ "$ready" == true ]] || { cat "$tmp/dep-a"; wait "$a" || true; return 1; }
 PGAPPNAME=dependency_b psql -X -v ON_ERROR_STOP=1 >"$tmp/dep-b" 2>&1 <<SQL &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1400000-0000-4000-8000-000000000002',true);
$second
commit;
SQL
 local b=$! blocked=false
 for i in $(seq 1 80); do
  if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='dependency_b' and wait_event_type='Lock'") == 1 ]]; then blocked=true; break; fi
  sleep .05
 done
 wait "$a" || { cat "$tmp/dep-a"; return 1; }
 if wait "$b"; then echo 'Conflicting dependency operation unexpectedly succeeded'; return 1; fi
 grep -Fq "$expected_error" "$tmp/dep-b" || { cat "$tmp/dep-b"; return 1; }
 [[ "$blocked" == true ]] || { cat "$tmp/dep-a" "$tmp/dep-b"; echo 'dependency transaction did not wait'; return 1; }
}
dependency_race \
 "insert into public.payment_allocations(organization_id,payment_id,billing_document_id,amount,created_by) values(public.current_user_org_id(),'f1400000-0000-4000-8000-000000000001','a1420000-0000-4000-8000-000000000001',50,auth.uid());" \
 "select public.void_linked_receipt_payment('e1400000-0000-4000-8000-000000000001','CI allocation race');" \
 '已有請款分配或退款'
dependency_race \
 "select public.void_linked_receipt_payment('e1400000-0000-4000-8000-000000000003','CI refund race');" \
 "insert into public.customer_refunds(organization_id,quotation_id,payment_id,refund_number,amount,method,reason,created_by) select organization_id,'d1400000-0000-4000-8000-000000000001',payment_id,'CI-RACE-REFUND',10,'cash','CI race',auth.uid() from public.receipt_payment_links where receipt_id='e1400000-0000-4000-8000-000000000003';" \
 '僅有效收款'
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
 if (select status from public.customer_payments where id='f1400000-0000-4000-8000-000000000001') is distinct from 'confirmed' then raise exception 'allocated payment incorrectly voided'; end if;
 if (select status from public.cash_receipt_reports where id='e1400000-0000-4000-8000-000000000001') is distinct from 'confirmed' then raise exception 'allocated receipt incorrectly cancelled'; end if;
 if (select count(*) from public.payment_allocations where payment_id='f1400000-0000-4000-8000-000000000001')<>1 then raise exception 'allocation lost'; end if;
 if exists(select 1 from public.customer_refunds where refund_number='CI-RACE-REFUND') then raise exception 'late refund persisted'; end if;
 if (select p.status from public.customer_payments p join public.receipt_payment_links l on l.payment_id=p.id where l.receipt_id='e1400000-0000-4000-8000-000000000003') is distinct from 'void' then raise exception 'void payment state lost'; end if;
 if (select status from public.cash_receipt_reports where id='e1400000-0000-4000-8000-000000000003') is distinct from 'cancelled' then raise exception 'void receipt state lost'; end if;
end $$;
SQL

# Independent advance settlement: the second administrator waits, then rejects the duplicate.
psql -X -v ON_ERROR_STOP=1 <<'SQL'
select set_config('request.jwt.claim.sub','b1400000-0000-4000-8000-000000000001',false);
insert into public.employee_advances(id,organization_id,employee_id,employee_name,site_id,item,amount,status)
values('a1430000-0000-4000-8000-000000000001',public.current_user_org_id(),auth.uid(),'CI boss','c1400000-0000-4000-8000-000000000001','CI advance race',123,'open');
SQL
dependency_race \
 "select public.settle_employee_advances_atomic(array['a1430000-0000-4000-8000-000000000001'::uuid]);" \
 "select public.settle_employee_advances_atomic(array['a1430000-0000-4000-8000-000000000001'::uuid]);" \
 '代墊已核銷'
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
 if (select count(*) from public.employee_advances a join public.expense_reports e on e.id=a.expense_report_id where a.id='a1430000-0000-4000-8000-000000000001' and a.status='settled' and e.status='confirmed' and e.amount=123)<>1 then raise exception 'settlement state mismatch'; end if;
 if (select count(*) from public.expense_reports where organization_id='a1400000-0000-4000-8000-000000000001' and item='代墊核銷 · 1 筆')<>1 then raise exception 'duplicate expense persisted'; end if;
end $$;
SQL
