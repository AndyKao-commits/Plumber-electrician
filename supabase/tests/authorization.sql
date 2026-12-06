-- Synthetic fixtures only. Fail on any unexpected authorization result.
begin;
insert into public.organizations(id,name) values
('a0000000-0000-4000-8000-000000000001','CI organization A'),
('a0000000-0000-4000-8000-000000000002','CI organization B');
insert into public.profiles(id,organization_id,name,role,access_template,permission_overrides) values
('b0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','CI owner','boss','owner',null),
('b0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','CI supervisor','employee','admin',null),
('b0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','CI worker','employee','member',null),
('b0000000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000001','CI delegated','employee','member','{"quotes":true,"site_delete":true}'::jsonb),
('b0000000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000002','CI outsider','boss','owner',null);
-- Set JWT subject before inserting sites because legacy triggers derive the organization.
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
insert into public.sites(id,organization_id,name) values
('c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','CI site A');
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000005',true);
insert into public.sites(id,organization_id,name) values
('c0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000002','CI site B');
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
do $$ begin
 if not public.current_user_feature_enabled('quotes') or not public.current_user_feature_enabled('site_delete') then raise exception 'owner feature regression'; end if;
 if not public.current_user_is_boss_like() then raise exception 'owner role regression'; end if;
 if not exists(select 1 from public.organizations where id=public.current_user_org_id() and name='CI organization A') then raise exception 'own quote organization heading unavailable'; end if;
 if exists(select 1 from public.organizations where id='a0000000-0000-4000-8000-000000000002') then raise exception 'cross-org company heading exposed'; end if;
 perform public.get_site_history_counts('c0000000-0000-4000-8000-000000000001');
 if public.photo_path_allowed('a0000000-0000-4000-8000-000000000002/b0000000-0000-4000-8000-000000000005/receipt-test.jpg',false) then raise exception 'cross-org attachment exposure'; end if;
end $$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
do $$ begin
 if not public.current_user_feature_enabled('quotes') or public.current_user_feature_enabled('site_delete') or public.current_user_is_boss_like() then raise exception 'supervisor feature regression'; end if;
end $$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000003',true);
do $$ begin
 if public.current_user_feature_enabled('quotes') or public.current_user_feature_enabled('site_delete') then raise exception 'worker feature escalation'; end if;
 -- Verify actual table policies, not only helper return values.
 if exists(select 1 from public.sites where id='c0000000-0000-4000-8000-000000000002') then raise exception 'cross-org site SELECT allowed'; end if;
 delete from public.sites where id='c0000000-0000-4000-8000-000000000001';
 if found then raise exception 'worker site DELETE allowed'; end if;
 update public.sites set name='unauthorized change' where id='c0000000-0000-4000-8000-000000000002';
 if found then raise exception 'cross-org site UPDATE allowed'; end if;
 begin
  insert into public.employee_advances(organization_id,employee_id,employee_name,item,amount,status)
  values('a0000000-0000-4000-8000-000000000001',auth.uid(),'CI worker','CI forbidden settlement',100,'settled');
  raise exception 'worker inserted settled advance';
 exception when insufficient_privilege then null;
 end;
 insert into public.employee_advances(id,organization_id,employee_id,employee_name,item,amount,status)
 values('d0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001',auth.uid(),'CI worker','CI valid advance',100,'open');
 update public.employee_advances set status='settled' where id='d0000000-0000-4000-8000-000000000001';
 if found then raise exception 'worker advance UPDATE allowed'; end if;
 if not exists(select 1 from public.employee_advances where id='d0000000-0000-4000-8000-000000000001' and status='open') then raise exception 'worker own advance SELECT failed'; end if;
 -- Expense threshold and receipt review are exercised through actual RLS writes.
 insert into public.expense_reports(id,organization_id,site_id,site_name,item,amount,status,reported_by,reported_by_name,reviewed_by,reviewed_at)
 values('e0000000-0000-4000-8000-000000000001',public.current_user_org_id(),'c0000000-0000-4000-8000-000000000001','CI site A','CI small expense',100,'confirmed',auth.uid(),'CI worker',auth.uid(),now());
 begin
  insert into public.expense_reports(organization_id,site_id,site_name,item,amount,status,reported_by,reported_by_name,reviewed_by,reviewed_at)
  values(public.current_user_org_id(),'c0000000-0000-4000-8000-000000000001','CI site A','CI forbidden expense',3000,'confirmed',auth.uid(),'CI worker',auth.uid(),now());
  raise exception 'worker bypassed expense threshold';
 exception when insufficient_privilege then null;
 end;
 insert into public.expense_reports(id,organization_id,site_id,site_name,item,amount,status,reported_by,reported_by_name)
 values('e0000000-0000-4000-8000-000000000002',public.current_user_org_id(),'c0000000-0000-4000-8000-000000000001','CI site A','CI large expense',3000,'pending_review',auth.uid(),'CI worker');
 update public.expense_reports set status='confirmed',reviewed_by=auth.uid(),reviewed_at=now() where id='e0000000-0000-4000-8000-000000000002';
 if found then raise exception 'worker approved large expense'; end if;
 insert into public.cash_receipt_reports(id,organization_id,site_id,site_name,amount,status,reported_by,reported_by_name)
 values('f0000000-0000-4000-8000-000000000001',public.current_user_org_id(),'c0000000-0000-4000-8000-000000000001','CI site A',500,'pending_confirm',auth.uid(),'CI worker');
 begin
  insert into public.cash_receipt_reports(organization_id,site_id,site_name,amount,status,reported_by,reported_by_name,confirmed_by,confirmed_at)
  values(public.current_user_org_id(),'c0000000-0000-4000-8000-000000000001','CI site A',500,'confirmed',auth.uid(),'CI worker',auth.uid(),now());
  raise exception 'worker inserted confirmed receipt';
 exception when insufficient_privilege then null;
 end;
 update public.cash_receipt_reports set status='confirmed',confirmed_by=auth.uid(),confirmed_at=now() where id='f0000000-0000-4000-8000-000000000001';
 if found then raise exception 'worker confirmed own receipt'; end if;
 -- A worker must not execute the privileged settlement RPC.
 begin
  perform public.settle_employee_advances_atomic(array['d0000000-0000-4000-8000-000000000001'::uuid]);
  raise exception 'worker settlement RPC succeeded';
 exception when raise_exception then
  if sqlerrm not like '%僅管理員可核銷代墊%' then raise; end if;
 end;
 -- A second advance allows independent cancellation to be verified.
 insert into public.employee_advances(id,organization_id,employee_id,employee_name,site_id,item,amount,status)
 values('d0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001',auth.uid(),'CI worker','c0000000-0000-4000-8000-000000000001','CI second advance',200,'open');


 if not public.photo_path_allowed('a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/receipt-test.jpg',false) then raise exception 'own receipt blocked'; end if;
 if public.photo_path_allowed('a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000002/receipt-test.jpg',false) then raise exception 'other receipt exposed'; end if;
 begin
  perform public.get_site_history_counts('c0000000-0000-4000-8000-000000000001');
  raise exception 'unexpected authorization success';
 exception when raise_exception then
  if sqlerrm not like '%無權檢查案件刪除%' then raise; end if;
 end;
end $$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000004',true);
do $$ begin
 if not public.current_user_feature_enabled('quotes') or not public.current_user_feature_enabled('site_delete') then raise exception 'explicit grant ignored'; end if;
 perform public.get_site_history_counts('c0000000-0000-4000-8000-000000000001');
 begin
  perform public.get_site_history_counts('c0000000-0000-4000-8000-000000000002');
  raise exception 'unexpected cross-org success';
 exception when raise_exception then
  if sqlerrm not like '%找不到案件%' then raise; end if;
 end;
end $$;
-- Exercise manager settlement and cancellation with actual database writes.
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
do $$
declare ids uuid[]; first_expense uuid; second_expense uuid;
begin
 update public.expense_reports set status='confirmed',reviewed_by=auth.uid(),reviewed_at=now() where id='e0000000-0000-4000-8000-000000000002';
 if not found then raise exception 'manager expense approval blocked'; end if;
 update public.cash_receipt_reports set status='confirmed',confirmed_by=auth.uid(),confirmed_at=now() where id='f0000000-0000-4000-8000-000000000001';
 if not found then raise exception 'manager receipt confirmation blocked'; end if;
 ids:=public.settle_employee_advances_atomic(array['d0000000-0000-4000-8000-000000000001'::uuid,'d0000000-0000-4000-8000-000000000002'::uuid]);
 if cardinality(ids) is distinct from 2 then raise exception 'settlement must create two expenses'; end if;
 select expense_report_id into first_expense from public.employee_advances where id='d0000000-0000-4000-8000-000000000001' and status='settled';
 select expense_report_id into second_expense from public.employee_advances where id='d0000000-0000-4000-8000-000000000002' and status='settled';
 if first_expense is null or second_expense is null or first_expense=second_expense then raise exception 'independent expense links missing'; end if;
 if not exists(select 1 from public.expense_reports where id=first_expense and amount=100 and status='confirmed') then raise exception 'first settlement amount or status incorrect'; end if;
 if not exists(select 1 from public.expense_reports where id=second_expense and amount=200 and status='confirmed' and site_id='c0000000-0000-4000-8000-000000000001') then raise exception 'second settlement amount, status or site incorrect'; end if;
 begin
  perform public.settle_employee_advances_atomic(array['d0000000-0000-4000-8000-000000000001'::uuid]);
  raise exception 'duplicate settlement succeeded';
 exception when raise_exception then
  if sqlerrm not like '%代墊已核銷%' then raise; end if;
 end;
 begin
  update public.expense_reports set status='cancelled' where id=first_expense;
  raise exception 'direct settlement cancellation allowed';
 exception when raise_exception then
  if sqlerrm not like '%請先透過代墊取消核銷%' then raise; end if;
 end;
 begin
  update public.expense_reports set amount=1 where id=first_expense;
  raise exception 'settlement amount modification allowed';
 exception when raise_exception then
  if sqlerrm not like '%請先透過代墊取消核銷%' then raise; end if;
 end;
 -- A confirmed expense may already be hidden from DELETE by RLS.
 begin
  delete from public.expense_reports where id=first_expense;
  if found then raise exception 'settlement expense deleted'; end if;
 exception when raise_exception then
  if sqlerrm not like '%核銷支出有代墊歷史%' then raise; end if;
 end;
 perform public.cancel_employee_advance_atomic('d0000000-0000-4000-8000-000000000001');
 if not exists(select 1 from public.employee_advances where id='d0000000-0000-4000-8000-000000000001' and status='cancelled') then raise exception 'advance cancellation failed'; end if;
 if not exists(select 1 from public.expense_reports where id=first_expense and status='cancelled') then raise exception 'linked expense cancellation failed'; end if;
 begin
  delete from public.expense_reports where id=first_expense;
  if found then raise exception 'cancelled settlement history deleted'; end if;
 exception when raise_exception then
  if sqlerrm not like '%核銷支出有代墊歷史%' then raise; end if;
 end;
 if not exists(select 1 from public.expense_reports where id=first_expense and status='cancelled') then raise exception 'settlement history missing'; end if;
 if not exists(select 1 from public.employee_advances where id='d0000000-0000-4000-8000-000000000002' and status='settled') or not exists(select 1 from public.expense_reports where id=second_expense and status='confirmed') then raise exception 'independent settlement was incorrectly cancelled'; end if;
end $$;
-- Real billing lifecycle, not a simulated RPC.
do $billing$
declare q uuid; m uuid; d uuid; m2 uuid; d2 uuid; p uuid;
begin
 insert into public.quotations(organization_id,project_id,title,tax_mode,workflow_status,quote_number,created_by)
 values(public.current_user_org_id(),'c0000000-0000-4000-8000-000000000001','CI billing quote','exclusive','accepted','CI-BILLING',auth.uid()) returning id into q;
 insert into public.billing_milestones(organization_id,quotation_id,code,title,planned_amount,created_by)
 values(public.current_user_org_id(),q,'CI-1','CI milestone',1000,auth.uid()) returning id into m;
 perform public.manage_billing_record(q,m,'edit_milestone','CI revised',1200);
 if not exists(select 1 from public.billing_milestones where id=m and title='CI revised' and planned_amount=1200) then raise exception 'milestone edit failed'; end if;
 insert into public.billing_documents(organization_id,quotation_id,milestone_id,document_number,title,tax_mode,status,amount_after_tax,snapshot,created_by)
 values(public.current_user_org_id(),q,m,'CI-DOC-1','CI invoice','exclusive','issued',1200,'{"ci":true}'::jsonb,auth.uid()) returning id into d;
 update public.billing_milestones set status='billed' where id=m;
 perform public.manage_billing_record(q,d,'void_document');
 if not exists(select 1 from public.billing_documents where id=d and status='void' and amount_after_tax=1200 and snapshot='{"ci":true}'::jsonb and voided_by=auth.uid()) then raise exception 'void failed or changed original snapshot'; end if;
 if not exists(select 1 from public.billing_milestones where id=m and status='planned') then raise exception 'void did not reopen milestone'; end if;
 begin
  perform public.manage_billing_record(q,m,'delete_milestone');
  raise exception 'historical milestone deletion allowed';
 exception when raise_exception then
  if sqlerrm not like '%有歷史文件%' then raise; end if;
 end;
 insert into public.billing_milestones(organization_id,quotation_id,code,title,planned_amount,created_by)
 values(public.current_user_org_id(),q,'CI-2','CI allocated milestone',500,auth.uid()) returning id into m2;
 insert into public.billing_documents(organization_id,quotation_id,milestone_id,document_number,title,tax_mode,status,amount_after_tax,created_by)
 values(public.current_user_org_id(),q,m2,'CI-DOC-2','CI allocated invoice','exclusive','issued',500,auth.uid()) returning id into d2;
 insert into public.customer_payments(organization_id,quotation_id,payment_number,amount,method,created_by)
 values(public.current_user_org_id(),q,'CI-PAY-1',500,'cash',auth.uid()) returning id into p;
 insert into public.payment_allocations(organization_id,payment_id,billing_document_id,amount,created_by)
 values(public.current_user_org_id(),p,d2,500,auth.uid());
 begin
  perform public.manage_billing_record(q,d2,'void_document');
  raise exception 'allocated document void allowed';
 exception when raise_exception then
  if sqlerrm not like '%已有收款或預收抵充關聯%' then raise; end if;
 end;
 if not exists(select 1 from public.billing_documents where id=d2 and status='issued') then raise exception 'allocated document was modified'; end if;
 -- Direct writes must not bypass the RPC's financial history protection.
 begin
  update public.billing_documents set status='void' where id=d2;
  raise exception 'direct allocated document void allowed';
 exception when raise_exception then
  if sqlerrm not like '%已有收款或預收抵充關聯%' then raise; end if;
 end;
 begin
  update public.billing_documents set amount_after_tax=1 where id=d;
  raise exception 'void history amount modified';
 exception when raise_exception then
  if sqlerrm not like '%作廢請款文件不可修改%' then raise; end if;
 end;
 begin
  delete from public.billing_documents where id=d;
  raise exception 'void history deleted';
 exception when raise_exception then
  if sqlerrm not like '%正式或作廢請款文件不可刪除%' then raise; end if;
 end;
 begin
  delete from public.billing_documents where id=d2;
  raise exception 'issued document deleted';
 exception when raise_exception then
  if sqlerrm not like '%正式或作廢請款文件不可刪除%' then raise; end if;
 end;
 begin
  update public.billing_documents set status='void',amount_after_tax=1 where id=d2;
  raise exception 'issued amount rewritten during void';
 exception when raise_exception then
  if sqlerrm not like '%正式請款文件內容不可修改%' then raise; end if;
 end;
 -- Reissue a new document on the reopened milestone, then use direct UPDATE.
 insert into public.billing_documents(organization_id,quotation_id,milestone_id,document_number,title,tax_mode,status,amount_after_tax,created_by)
 values(public.current_user_org_id(),q,m,'CI-DOC-3','CI direct void','exclusive','issued',1200,auth.uid()) returning id into d;
 update public.billing_milestones set status='billed' where id=m;
 update public.billing_documents set status='void' where id=d;
 if not exists(select 1 from public.billing_documents where id=d and status='void' and voided_by=auth.uid() and voided_at is not null) then raise exception 'direct void metadata missing'; end if;
 if not exists(select 1 from public.billing_milestones where id=m and status='planned') then raise exception 'direct void did not reopen milestone'; end if;

 -- Create an independent issued document with only an advance application.
 insert into public.billing_documents(organization_id,quotation_id,milestone_id,document_number,title,tax_mode,status,amount_after_tax,created_by)
 values(public.current_user_org_id(),q,m,'CI-DOC-4','CI advance allocation','exclusive','issued',1200,auth.uid()) returning id into d;
 insert into public.customer_advances(organization_id,quotation_id,advance_number,amount,remaining_amount,created_by)
 values(public.current_user_org_id(),q,'CI-ADV-1',300,0,auth.uid()) returning id into p;
 insert into public.advance_applications(organization_id,advance_id,billing_document_id,amount,created_by)
 values(public.current_user_org_id(),p,d,300,auth.uid());
 begin
  perform public.manage_billing_record(q,d,'void_document');
  raise exception 'advance-backed RPC void allowed';
 exception when raise_exception then
  if sqlerrm not like '%已有收款或預收抵充關聯%' then raise; end if;
 end;
 begin
  update public.billing_documents set status='void' where id=d;
  raise exception 'advance-backed direct void allowed';
 exception when raise_exception then
  if sqlerrm not like '%已有收款或預收抵充關聯%' then raise; end if;
 end;
 if not exists(select 1 from public.billing_documents where id=d and status='issued') then raise exception 'advance-backed document modified'; end if;
end $billing$;
-- Existing quote read authorization also protects export source data.
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000003',true);
do $quote_export$
begin
 if exists(select 1 from public.quotations where quote_number='CI-BILLING') then raise exception 'worker can read unauthorized quote export source'; end if;
end $quote_export$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000005',true);
do $quote_export$
begin
 if not exists(select 1 from public.organizations where id=public.current_user_org_id() and name='CI organization B') then raise exception 'second organization heading unavailable'; end if;
 if exists(select 1 from public.organizations where id='a0000000-0000-4000-8000-000000000001') or exists(select 1 from public.quotations where quote_number='CI-BILLING') then raise exception 'cross-org export source exposed'; end if;
end $quote_export$;
-- Online attendance correction: actual authenticated inserts and uniqueness.
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000003',true);
do $correction$
declare op uuid := 'e0000000-0000-4000-8000-000000000001';
begin
 insert into public.attendance_corrections(organization_id,user_id,client_operation_id,proposed_clock_in_at,reason,status)
 values(public.current_user_org_id(),auth.uid(),op,'2026-12-06T01:00:00Z','CI online correction','pending');
 begin
  insert into public.attendance_corrections(organization_id,user_id,client_operation_id,proposed_clock_in_at,reason,status)
  values(public.current_user_org_id(),auth.uid(),op,'2026-12-06T01:00:00Z','CI online correction','pending');
  raise exception 'duplicate correction accepted';
 exception when unique_violation then null;
 end;
 if (select count(*) from public.attendance_corrections where client_operation_id=op) <> 1 then raise exception 'correction uniqueness failed'; end if;
 begin
  insert into public.attendance_corrections(organization_id,user_id,proposed_clock_in_at,reason,status)
  values(public.current_user_org_id(),auth.uid(),'2026-12-06T01:00:00Z','CI forbidden approval','approved');
  raise exception 'worker inserted approved correction';
 exception when insufficient_privilege then null;
 end;
 begin
  insert into public.attendance_corrections(organization_id,user_id,proposed_clock_in_at,proposed_site_id,reason,status)
  values(public.current_user_org_id(),auth.uid(),'2026-12-06T01:00:00Z','c0000000-0000-4000-8000-000000000002','CI foreign site','pending');
  raise exception 'foreign correction site accepted';
 exception when insufficient_privilege then null;
 end;
 update public.attendance_corrections set status='approved' where client_operation_id=op;
 if found then raise exception 'worker self approval allowed'; end if;
end $correction$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000005',true);
do $correction$
begin
 if exists(select 1 from public.attendance_corrections where client_operation_id='e0000000-0000-4000-8000-000000000001') then raise exception 'foreign correction visible'; end if;
end $correction$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
do $correction$
begin
 begin
  update public.attendance_corrections set client_operation_id=null where client_operation_id='e0000000-0000-4000-8000-000000000001';
  raise exception 'correction key mutation accepted';
 exception when raise_exception then
  if sqlerrm not like '%補打卡申請識別不可修改%' then raise; end if;
 end;
 update public.attendance_corrections set status='approved',reviewed_by=auth.uid(),reviewed_at=now(),effective_clock_in_at=proposed_clock_in_at,effective_clock_out_at=proposed_clock_out_at,effective_site_id=proposed_site_id where client_operation_id='e0000000-0000-4000-8000-000000000001';
 if not found then raise exception 'owner correction approval blocked'; end if;
end $correction$;
-- Exercise the real atomic approval RPC under authenticated identities.
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000003',true);
insert into public.attendance_corrections(id,organization_id,user_id,proposed_clock_in_at,proposed_clock_out_at,reason,status)
values('e0000000-0000-4000-8000-000000000011',public.current_user_org_id(),auth.uid(),'2026-11-01T01:00:00Z','2026-11-01T09:00:00Z','CI atomic closed shift','pending'),
('e0000000-0000-4000-8000-000000000012',public.current_user_org_id(),auth.uid(),'2026-11-02T01:00:00Z',null,'CI historical open shift','pending'),
('e0000000-0000-4000-8000-000000000013',public.current_user_org_id(),auth.uid(),'2026-11-03T01:00:00Z','2026-11-04T01:00:00Z','CI invalid cross day','pending');
do $atomic$
begin
 begin
  perform public.approve_attendance_correction_atomic('e0000000-0000-4000-8000-000000000011');
  raise exception 'worker RPC approval allowed';
 exception when raise_exception then
  if sqlerrm not like '%無權核准補打卡%' then raise; end if;
 end;
end $atomic$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000005',true);
do $atomic$
begin
 begin
  perform public.approve_attendance_correction_atomic('e0000000-0000-4000-8000-000000000011');
  raise exception 'foreign RPC approval allowed';
 exception when raise_exception then
  if sqlerrm not like '%找不到待核准補打卡申請或已處理%' then raise; end if;
 end;
end $atomic$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
do $atomic$
declare c public.attendance_corrections%rowtype;
begin
 c := public.approve_attendance_correction_atomic('e0000000-0000-4000-8000-000000000011');
 if c.status <> 'approved' or c.reviewed_by is distinct from auth.uid() or c.effective_clock_out_at is distinct from '2026-11-01T09:00:00Z'::timestamptz then raise exception 'atomic review result invalid'; end if;
 if (select count(*) from public.attendance where user_id=c.user_id and clock_in_at=c.effective_clock_in_at and clock_out_at=c.effective_clock_out_at and status='clocked_out') <> 1 then raise exception 'atomic attendance missing or duplicated'; end if;
 begin
  perform public.approve_attendance_correction_atomic(c.id);
  raise exception 'repeat RPC approval allowed';
 exception when raise_exception then
  if sqlerrm not like '%找不到待核准補打卡申請或已處理%' then raise; end if;
 end;
 c := public.approve_attendance_correction_atomic('e0000000-0000-4000-8000-000000000012');
 if c.effective_clock_out_at is distinct from public.attendance_day_end(c.proposed_clock_in_at) then raise exception 'historical auto-close effective time mismatch'; end if;
 if not exists(select 1 from public.attendance where user_id=c.user_id and clock_in_at=c.effective_clock_in_at and clock_out_at=c.effective_clock_out_at and status='clocked_out') then raise exception 'historical auto-close missing'; end if;
 begin
  perform public.approve_attendance_correction_atomic('e0000000-0000-4000-8000-000000000013');
  raise exception 'cross-day approval allowed';
 exception when raise_exception then
  if sqlerrm not like '%補打卡時間不可跨日或倒置%' then raise; end if;
 end;
 if not exists(select 1 from public.attendance_corrections where id='e0000000-0000-4000-8000-000000000013' and status='pending') or exists(select 1 from public.attendance where user_id=c.user_id and clock_in_at='2026-11-03T01:00:00Z') then raise exception 'invalid approval mutated data'; end if;
end $atomic$;
-- Inject a failure specifically on the second write, after attendance INSERT.
-- This test-only trigger is created inside the enclosing rolled-back fixture transaction.
reset role;
create function public.ci_fail_correction_review() returns trigger language plpgsql as $fail$
begin
 if new.id='e0000000-0000-4000-8000-000000000014' and new.status='approved' then
  if not exists(select 1 from public.attendance where organization_id=new.organization_id and user_id=new.user_id and clock_in_at=new.proposed_clock_in_at) then
   raise exception 'CI attendance was not written before review';
  end if;
  raise exception 'CI forced second write failure';
 end if;
 return new;
end $fail$;
create trigger ci_fail_correction_review before update on public.attendance_corrections for each row execute function public.ci_fail_correction_review();
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000003',true);
insert into public.attendance_corrections(id,organization_id,user_id,proposed_clock_in_at,proposed_clock_out_at,reason,status)
values('e0000000-0000-4000-8000-000000000014',public.current_user_org_id(),auth.uid(),'2026-11-04T01:00:00Z','2026-11-04T09:00:00Z','CI rollback after attendance insert','pending');
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
do $rollback_test$
begin
 begin
  perform public.approve_attendance_correction_atomic('e0000000-0000-4000-8000-000000000014');
  raise exception 'forced failure did not propagate';
 exception when raise_exception then
  if sqlerrm <> 'CI forced second write failure' then raise; end if;
 end;
 if exists(select 1 from public.attendance where organization_id=public.current_user_org_id() and user_id='b0000000-0000-4000-8000-000000000003' and clock_in_at='2026-11-04T01:00:00Z') then raise exception 'first write survived rollback'; end if;
 if not exists(select 1 from public.attendance_corrections where id='e0000000-0000-4000-8000-000000000014' and status='pending' and reviewed_by is null and reviewed_at is null) then raise exception 'request changed despite rollback'; end if;
end $rollback_test$;
reset role;
drop trigger ci_fail_correction_review on public.attendance_corrections;
drop function public.ci_fail_correction_review();
set local role authenticated;
-- Storage metadata operations as actual authenticated roles.
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000003',true);
do $storage_test$
declare own_path text := 'a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/receipt-ci.jpg';
 other_path text := 'a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000002/receipt-ci.jpg';
begin
 insert into storage.objects(bucket_id,name) values('site-photos',own_path);
 if not exists(select 1 from storage.objects where bucket_id='site-photos' and name=own_path) then raise exception 'own storage object invisible'; end if;
 update storage.objects set name=own_path||'.renamed' where bucket_id='site-photos' and name=own_path;
 if found then raise exception 'worker storage rename allowed'; end if;
 if not exists(select 1 from storage.objects where bucket_id='site-photos' and name=own_path) then raise exception 'storage original object missing'; end if;

 begin
  insert into storage.objects(bucket_id,name) values('site-photos',other_path);
  raise exception 'other user storage insert allowed';
 exception when insufficient_privilege then null;
 end;
 delete from storage.objects where bucket_id='site-photos' and name=own_path;
 if not found then raise exception 'unlinked own storage cleanup blocked'; end if;
 insert into storage.objects(bucket_id,name) values('site-photos',own_path);
 insert into public.photo_uploads(organization_id,uploaded_by,site_id,storage_path,source,status)
 values(public.current_user_org_id(),auth.uid(),'c0000000-0000-4000-8000-000000000001',own_path,'app-receipt','linked');
 insert into public.expense_reports(organization_id,site_id,site_name,item,amount,receipt_photo_path,status,reported_by,reported_by_name)
 values(public.current_user_org_id(),'c0000000-0000-4000-8000-000000000001','CI site A','CI linked receipt',50,own_path,'pending_review',auth.uid(),'CI worker');
 delete from storage.objects where bucket_id='site-photos' and name=own_path;
 if found then raise exception 'linked evidence deletion allowed'; end if;
end $storage_test$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
do $storage_test$
begin
 if exists(select 1 from storage.objects where name='a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/receipt-ci.jpg') then raise exception 'other staff receipt visible'; end if;
end $storage_test$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
do $storage_test$
begin
 if not exists(select 1 from storage.objects where name='a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/receipt-ci.jpg') then raise exception 'manager receipt read blocked'; end if;
 update storage.objects set name=name||'.renamed' where bucket_id='site-photos' and name='a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/receipt-ci.jpg';
 if found then raise exception 'manager evidence rename allowed'; end if;

 delete from storage.objects where name='a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/receipt-ci.jpg';
 if found then raise exception 'manager deleted linked evidence'; end if;
end $storage_test$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000005',true);
do $storage_test$
begin
 if exists(select 1 from storage.objects where name='a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/receipt-ci.jpg') then raise exception 'cross-org storage read allowed'; end if;
end $storage_test$;
-- Legacy LINE financial evidence has no receipt filename prefix.
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000003',true);
do $legacy$
declare path text := 'a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/legacy-line-ci.jpg';
begin
 insert into storage.objects(bucket_id,name) values('site-photos',path);
 insert into public.photo_uploads(organization_id,uploaded_by,site_id,storage_path,source,status)
 values(public.current_user_org_id(),auth.uid(),'c0000000-0000-4000-8000-000000000001',path,'line','linked');
 insert into public.expense_reports(organization_id,site_id,site_name,item,amount,receipt_photo_path,status,reported_by,reported_by_name)
 values(public.current_user_org_id(),'c0000000-0000-4000-8000-000000000001','CI site A','CI legacy evidence',50,path,'pending_review',auth.uid(),'CI worker');
 if not exists(select 1 from storage.objects where name=path) or not exists(select 1 from public.photo_uploads where storage_path=path) then raise exception 'legacy owner read blocked'; end if;
 delete from storage.objects where name=path;
 if found then raise exception 'legacy evidence deletion allowed'; end if;
 delete from public.photo_uploads where storage_path=path;
 if found then raise exception 'legacy metadata deletion allowed'; end if;
end $legacy$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
do $legacy$
declare path text := 'a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/legacy-line-ci.jpg';
begin
 if exists(select 1 from storage.objects where name=path) or exists(select 1 from public.photo_uploads where storage_path=path) then raise exception 'legacy evidence exposed to other staff'; end if;
end $legacy$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
do $legacy$
declare path text := 'a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/legacy-line-ci.jpg';
begin
 if not exists(select 1 from storage.objects where name=path) or not exists(select 1 from public.photo_uploads where storage_path=path) then raise exception 'legacy manager read blocked'; end if;
 delete from storage.objects where name=path;
 if found then raise exception 'manager deleted legacy evidence'; end if;
end $legacy$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000005',true);
do $legacy$
declare path text := 'a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/legacy-line-ci.jpg';
begin
 if exists(select 1 from storage.objects where name=path) or exists(select 1 from public.photo_uploads where storage_path=path) then raise exception 'legacy evidence exposed across organizations'; end if;
end $legacy$;
-- Construction photo site assignment and ownership.
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
insert into public.site_members(organization_id,site_id,user_id)
values(public.current_user_org_id(),'c0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000003');
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000003',true);
do $photo_test$
declare path text := 'a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/construction-ci.jpg';
begin
 insert into storage.objects(bucket_id,name) values('site-photos',path);
 insert into public.photo_uploads(organization_id,uploaded_by,site_id,storage_path,source,status)
 values(public.current_user_org_id(),auth.uid(),'c0000000-0000-4000-8000-000000000001',path,'app','linked');
 if not exists(select 1 from storage.objects where name=path) then raise exception 'assigned worker cannot read own photo'; end if;
 begin
  update public.photo_uploads set uploaded_by='b0000000-0000-4000-8000-000000000004' where storage_path=path;
  raise exception 'photo ownership changed';
 exception when raise_exception then
  if sqlerrm not like '%照片來源及所有權不可修改%' then raise; end if;
 end;
end $photo_test$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000004',true);
do $photo_test$
declare path text := 'a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/construction-ci.jpg';
begin
 if exists(select 1 from public.photo_uploads where storage_path=path) or exists(select 1 from storage.objects where name=path) then raise exception 'unassigned worker can read construction photo'; end if;
 begin
  insert into public.photo_uploads(organization_id,uploaded_by,site_id,storage_path,source,status)
  values(public.current_user_org_id(),auth.uid(),'c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000004/unassigned.jpg','app','linked');
  raise exception 'unassigned worker inserted construction photo';
 exception when insufficient_privilege then null;
 end;
 delete from storage.objects where name=path;
 if found then raise exception 'unassigned worker deleted construction photo'; end if;
end $photo_test$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
do $photo_test$
declare path text := 'a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/construction-ci.jpg';
begin
 if not exists(select 1 from storage.objects where name=path) then raise exception 'manager cannot read construction photo'; end if;
 delete from storage.objects where name=path;
 if not found then raise exception 'manager cannot delete construction photo'; end if;
 delete from public.photo_uploads where storage_path=path;
 if not found then raise exception 'manager cannot delete construction metadata'; end if;
end $photo_test$;
-- Scoped permanent purge is exercised on synthetic rows inside this rollback.
reset role;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
insert into public.sites(id,organization_id,name,status) values
('c0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','CI purge site','closed');
insert into public.quotations(id,organization_id,project_id,title,tax_mode) values
('c1000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000003','CI purge quote','exclusive');
insert into public.quotation_versions(organization_id,quotation_id,version_no,quote_number,snapshot) values
('a0000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000003',1,'CI-PURGE','{}'::jsonb);
insert into public.expense_reports(organization_id,site_id,site_name,item,amount,status,reported_by,reported_by_name) values
('a0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000003','CI purge site','CI material',100,'confirmed','b0000000-0000-4000-8000-000000000001','CI owner');
insert into public.cash_receipt_reports(organization_id,site_id,site_name,amount,status,reported_by,reported_by_name) values
('a0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000003','CI purge site',50,'confirmed','b0000000-0000-4000-8000-000000000001','CI owner');
insert into storage.objects(bucket_id,name) values('site-photos','a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000001/receipt-purge-ci.jpg');
insert into public.photo_uploads(organization_id,uploaded_by,site_id,storage_path,source,status) values
('a0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000001/receipt-purge-ci.jpg','app-receipt','linked');
update public.expense_reports set receipt_photo_path='a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000001/receipt-purge-ci.jpg'
where site_id='c0000000-0000-4000-8000-000000000003';
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000003',true);
do $purge$ begin
 begin
  perform public.get_site_purge_preview('c0000000-0000-4000-8000-000000000003');
  raise exception 'worker saw purge preview';
 exception when raise_exception then
  if sqlerrm not like '%無權檢查案件刪除%' then raise; end if;
 end;
end $purge$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000005',true);
do $purge$ begin
 begin
  perform public.get_site_purge_preview('c0000000-0000-4000-8000-000000000003');
  raise exception 'cross-org purge preview exposed';
 exception when raise_exception then
  if sqlerrm not like '%找不到案件%' then raise; end if;
 end;
end $purge$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
do $purge$
declare p jsonb; sid uuid := 'c0000000-0000-4000-8000-000000000003';
begin
 p:=public.get_site_purge_preview(sid);
 if (p->'counts'->>'quotations.project_id')::integer<>1
    or (p->'counts'->>'expense_reports.site_id')::integer<>1
    or (p->'nested'->>'quotation_versions')::integer<>1 then
   raise exception 'purge preview missed linked history';
 end if;
 begin
  perform public.purge_site_with_history(sid,'wrong name',p);
  raise exception 'wrong name accepted';
 exception when raise_exception then
  if sqlerrm not like '%案件名稱不符%' then raise; end if;
 end;
 begin
  perform public.purge_site_with_history(sid,'CI purge site',p || '{"version":999}'::jsonb);
  raise exception 'stale preview accepted';
 exception when raise_exception then
  if sqlerrm not like '%關聯資料已變更%' then raise; end if;
 end;
 if public.photo_path_allowed('a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000001/receipt-purge-ci.jpg',true) then
  raise exception 'finance evidence was deletable without purge approval';
 end if;
 if not public.prepare_site_purge(sid,p) then raise exception 'purge preparation failed'; end if;
 if not public.photo_path_allowed('a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000001/receipt-purge-ci.jpg',true) then raise exception 'scoped evidence delete denied'; end if;
 delete from storage.objects where bucket_id='site-photos' and name='a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000001/receipt-purge-ci.jpg';
 if not found then raise exception 'scoped evidence Storage delete failed'; end if;
 if (public.purge_site_with_history(sid,'CI purge site',p)->>'deleted')::boolean is not true then
  raise exception 'purge did not complete';
 end if;
 if exists(select 1 from public.sites where id=sid)
  or exists(select 1 from public.quotation_versions where quotation_id='c1000000-0000-4000-8000-000000000003')
  or exists(select 1 from public.expense_reports where site_id=sid)
  or exists(select 1 from public.cash_receipt_reports where site_id=sid)
  or exists(select 1 from public.photo_uploads where site_id=sid)
 then raise exception 'purge left linked history'; end if;
 if not exists(select 1 from public.sites where id='c0000000-0000-4000-8000-000000000001') then
  raise exception 'purge affected unrelated site';
 end if;
end $purge$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
 begin
  perform public.current_user_feature_enabled('quotes');
  raise exception 'anonymous function execution allowed';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;
rollback;
