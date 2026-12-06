#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 5432 && "${PGDATABASE:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
psql -X -v ON_ERROR_STOP=1 <<'SQL'
insert into public.organizations(id,name) values('a1000000-0000-4000-8000-000000000001','CI concurrency');
insert into public.profiles(id,organization_id,name,role,access_template) values
('b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','CI manager A','boss','owner'),
('b1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000001','CI manager B','employee','owner');
set role authenticated;
select set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000001',false);
insert into public.sites(id,organization_id,name) values('c1000000-0000-4000-8000-000000000001',public.current_user_org_id(),'CI concurrency site');
insert into public.employee_advances(id,organization_id,employee_id,employee_name,item,amount,status) values('d1000000-0000-4000-8000-000000000001',public.current_user_org_id(),auth.uid(),'CI manager A','CI concurrent advance',123,'open');
insert into public.quotations(id,organization_id,project_id,title,tax_mode,workflow_status,quote_number,created_by) values('e1000000-0000-4000-8000-000000000001',public.current_user_org_id(),'c1000000-0000-4000-8000-000000000001','CI concurrent quote','exclusive','accepted','CI-RACE',auth.uid());
insert into public.billing_milestones(id,organization_id,quotation_id,code,title,planned_amount,status,created_by) values('f1000000-0000-4000-8000-000000000001',public.current_user_org_id(),'e1000000-0000-4000-8000-000000000001','CI-RACE','CI milestone',500,'billed',auth.uid());
insert into public.billing_documents(id,organization_id,quotation_id,milestone_id,document_number,title,tax_mode,status,amount_after_tax,created_by) values('f2000000-0000-4000-8000-000000000001',public.current_user_org_id(),'e1000000-0000-4000-8000-000000000001','f1000000-0000-4000-8000-000000000001','CI-RACE-DOC','CI invoice','exclusive','issued',500,auth.uid());
insert into public.customer_payments(id,organization_id,quotation_id,payment_number,amount,method,created_by) values('f3000000-0000-4000-8000-000000000001',public.current_user_org_id(),'e1000000-0000-4000-8000-000000000001','CI-RACE-PAY',500,'cash',auth.uid());
insert into public.customer_advances(id,organization_id,quotation_id,advance_number,amount,remaining_amount,created_by) values('f4000000-0000-4000-8000-000000000001',public.current_user_org_id(),'e1000000-0000-4000-8000-000000000001','CI-RACE-ADV',100,100,auth.uid());
SQL
# A holds the row lock until B is demonstrably waiting on it.
race() {
  local first="$1" second="$2" expected="$3" label="$4"
  local app_a="ci_${label}_a" app_b="ci_${label}_b"
  PGAPPNAME="$app_a" psql -X -v ON_ERROR_STOP=1 >"$tmp/a" 2>&1 <<SQL &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000001',true);
set local statement_timeout='30s';
$first
select pg_sleep(8);
commit;
SQL
  local a=$!
  local ready=false
  for i in $(seq 1 100); do
    if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='$app_a' and wait_event='PgSleep'") == 1 ]]; then ready=true; break; fi
    sleep 0.05
  done
  if [[ $ready != true ]]; then cat "$tmp/a"; wait "$a" || true; return 1; fi
  PGAPPNAME="$app_b" psql -X -v ON_ERROR_STOP=1 >"$tmp/b" 2>&1 <<SQL &
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000002',true);
set local statement_timeout='30s';
$second
commit;
SQL
  local b=$! blocked=false
  for i in $(seq 1 100); do
    if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='$app_b' and wait_event_type='Lock' and cardinality(pg_blocking_pids(pid))>0") == 1 ]]; then blocked=true; break; fi
    sleep 0.05
  done
  wait "$a" || { cat "$tmp/a"; return 1; }
  if wait "$b"; then cat "$tmp/b"; echo "Unexpected second transaction success"; return 1; fi
  cat "$tmp/a" "$tmp/b"
  [[ $blocked == true ]] && grep -Fq "$expected" "$tmp/b"
}
settle="select public.settle_employee_advances_atomic(array['d1000000-0000-4000-8000-000000000001'::uuid]);"
race "$settle" "$settle" '代墊已核銷' settlement
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $verify$
begin
 if (select count(*) from public.expense_reports where organization_id='a1000000-0000-4000-8000-000000000001' and amount=123 and status='confirmed') <> 1 then raise exception 'duplicate settlement expense'; end if;
 if not exists(select 1 from public.employee_advances a join public.expense_reports e on e.id=a.expense_report_id where a.id='d1000000-0000-4000-8000-000000000001' and a.status='settled' and e.amount=123) then raise exception 'settlement link missing'; end if;
end $verify$;
SQL
void="update public.billing_documents set status='void' where id='f2000000-0000-4000-8000-000000000001';"
allocate="insert into public.payment_allocations(organization_id,payment_id,billing_document_id,amount,created_by) values(public.current_user_org_id(),'f3000000-0000-4000-8000-000000000001','f2000000-0000-4000-8000-000000000001',500,auth.uid());"
race "$void" "$allocate" '僅正式且未作廢的請款文件可分配收款' void_payment
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $verify$
begin
 if not exists(select 1 from public.billing_documents where id='f2000000-0000-4000-8000-000000000001' and status='void') or exists(select 1 from public.payment_allocations where billing_document_id='f2000000-0000-4000-8000-000000000001') then raise exception 'void/payment inconsistency'; end if;
end $verify$;
set role authenticated;
select set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000001',false);
insert into public.billing_documents(id,organization_id,quotation_id,milestone_id,document_number,title,tax_mode,status,amount_after_tax,created_by) values('f2000000-0000-4000-8000-000000000002',public.current_user_org_id(),'e1000000-0000-4000-8000-000000000001','f1000000-0000-4000-8000-000000000001','CI-RACE-DOC-2','CI invoice 2','exclusive','issued',500,auth.uid());
SQL
apply="insert into public.advance_applications(organization_id,advance_id,billing_document_id,amount,created_by) values(public.current_user_org_id(),'f4000000-0000-4000-8000-000000000001','f2000000-0000-4000-8000-000000000002',100,auth.uid());"
void2="update public.billing_documents set status='void' where id='f2000000-0000-4000-8000-000000000002';"
race "$apply" "$void2" '已有收款或預收抵充關聯' advance_void
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $verify$
begin
 if not exists(select 1 from public.billing_documents where id='f2000000-0000-4000-8000-000000000002' and status='issued') or (select count(*) from public.advance_applications where billing_document_id='f2000000-0000-4000-8000-000000000002') <> 1 then raise exception 'advance/void inconsistency'; end if;
end $verify$;
SQL
# Concurrent approval of the same missed punch: the second transaction must
# wait on the request row and fail without creating a second attendance.
psql -X -v ON_ERROR_STOP=1 <<'SQL'
set role authenticated;
select set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000002',false);
insert into public.attendance_corrections(id,organization_id,user_id,proposed_clock_in_at,proposed_clock_out_at,reason,status)
values('e1000000-0000-4000-8000-000000000011',public.current_user_org_id(),auth.uid(),'2026-11-05T01:00:00Z','2026-11-05T09:00:00Z','CI concurrent correction','pending');
SQL
approve="select public.approve_attendance_correction_atomic('e1000000-0000-4000-8000-000000000011');"
race "$approve" "$approve" '找不到待核准補打卡申請或已處理' attendance_approval
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $verify$
begin
 if (select count(*) from public.attendance where organization_id='a1000000-0000-4000-8000-000000000001' and user_id='b1000000-0000-4000-8000-000000000002' and clock_in_at='2026-11-05T01:00:00Z' and clock_out_at='2026-11-05T09:00:00Z' and status='clocked_out') <> 1 then raise exception 'concurrent approval attendance count mismatch'; end if;
 if not exists(select 1 from public.attendance_corrections where id='e1000000-0000-4000-8000-000000000011' and status='approved' and reviewed_by='b1000000-0000-4000-8000-000000000001') then raise exception 'concurrent approval result invalid'; end if;
end $verify$;
SQL
echo 'Concurrent transaction checks passed'
