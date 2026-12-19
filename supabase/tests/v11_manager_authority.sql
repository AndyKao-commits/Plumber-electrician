-- Run against disposable database after migrations.
begin;
do $$
declare p record; f text;
begin
select qual,with_check into strict p from pg_policies where schemaname='public' and tablename='case_operating_costs' and policyname='case_operating_costs_finance_all';
if p.qual not like '%current_user_is_boss_like%' or p.with_check not like '%current_user_is_boss_like%' then raise exception 'manager guard missing'; end if;
if p.qual like '%finance_authorized%' or p.with_check like '%finance_authorized%' then raise exception 'legacy grant remains'; end if;
if p.qual not like '%current_user_org_id%' or p.with_check not like '%current_user_org_id%' then raise exception 'organization guard missing'; end if;
select pg_get_functiondef('public.boss_set_member_access(uuid,text,text,boolean,uuid,jsonb,jsonb)'::regprocedure) into f;
if f not like '%finance_authorized = (p_access_template = ''owner'')%' then raise exception 'independent grant remains'; end if;
if f not like '%organization_id is distinct from v_actor_org%' then raise exception 'cross-org guard missing'; end if;
select pg_get_functiondef('public.admin_purge_member_profile(uuid,text)'::regprocedure) into f;
if f not like '%current_user_is_boss_like()%' or f not like '%organization_id=public.current_user_org_id()%' then raise exception 'account manager/org guard missing'; end if;
select pg_get_functiondef('public.admin_purge_unlinked_profile(uuid,text)'::regprocedure) into f;
if f not like '%organization_id is distinct from v_actor.organization_id%' or has_function_privilege('authenticated','public.admin_purge_unlinked_profile(uuid,text)','execute') then raise exception 'legacy purge guard missing or exposed'; end if;
if has_function_privilege('anon','public.boss_set_member_access(uuid,text,text,boolean,uuid,jsonb,jsonb)','execute') or has_function_privilege('anon','public.admin_purge_member_profile(uuid,text)','execute') then raise exception 'anonymous RPC access'; end if;
end $$;

-- Synthetic accounts and organizations. All writes rolled back.
insert into public.organizations(id,name) values
('a1100000-0000-4000-8000-000000000001','V11 CI A'),
('a1100000-0000-4000-8000-000000000002','V11 CI B');
insert into public.profiles(id,organization_id,name,role,access_template,finance_authorized) values
('b1100000-0000-4000-8000-000000000001','a1100000-0000-4000-8000-000000000001','CI owner','boss','owner',true),
('b1100000-0000-4000-8000-000000000002','a1100000-0000-4000-8000-000000000001','CI manager','employee','owner',false),
('b1100000-0000-4000-8000-000000000003','a1100000-0000-4000-8000-000000000001','CI supervisor','employee','admin',true),
('b1100000-0000-4000-8000-000000000004','a1100000-0000-4000-8000-000000000001','CI worker','employee','member',true),
('b1100000-0000-4000-8000-000000000005','a1100000-0000-4000-8000-000000000002','CI outsider','employee','member',false);
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
insert into public.sites(id,organization_id,name) values ('c1100000-0000-4000-8000-000000000001','a1100000-0000-4000-8000-000000000001','CI site A');
insert into public.quotations(id,organization_id,project_id,title,tax_mode,workflow_status,quote_number,created_by) values ('d1100000-0000-4000-8000-000000000001','a1100000-0000-4000-8000-000000000001','c1100000-0000-4000-8000-000000000001','CI quote','exclusive','accepted','CI-V11',auth.uid());
set local role authenticated;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
do $$ begin
 if not public.current_user_is_boss_like() or public.current_user_role() <> 'boss' then raise exception 'owner authority regression'; end if;
 insert into public.case_operating_costs(id,organization_id,quotation_id,kind,description,amount,created_by) values ('e1100000-0000-4000-8000-000000000001',public.current_user_org_id(),'d1100000-0000-4000-8000-000000000001','material','CI cost',100,auth.uid());
 perform public.boss_set_member_access('b1100000-0000-4000-8000-000000000004','師傅','member',true);
 if exists(select 1 from public.profiles where id='b1100000-0000-4000-8000-000000000004' and finance_authorized) then raise exception 'legacy finance flag accepted'; end if;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000002',true);
do $$ begin
 if not public.current_user_is_boss_like() or public.current_user_role() <> 'boss' then raise exception 'delegated owner authority regression'; end if;
 update public.case_operating_costs set amount=150 where id='e1100000-0000-4000-8000-000000000001';
 if not found then raise exception 'manager cost update blocked'; end if;
 perform public.boss_set_member_access('b1100000-0000-4000-8000-000000000004','師傅','member',false);
 begin
  perform public.boss_set_member_access('b1100000-0000-4000-8000-000000000005','管理員','owner',true);
  raise exception 'unexpected cross-org grant';
 exception when raise_exception then
  if sqlerrm not like '%不得跨組織設定%' then raise; end if;
 end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000003',true);
do $$ begin
 if public.current_user_is_boss_like() or public.current_user_role() <> 'admin' then raise exception 'supervisor escalated'; end if;
 if exists(select 1 from public.case_operating_costs where id='e1100000-0000-4000-8000-000000000001') then raise exception 'legacy finance flag exposes costs'; end if;
 begin
 insert into public.case_operating_costs(organization_id,quotation_id,kind,description,amount,created_by) values(public.current_user_org_id(),'d1100000-0000-4000-8000-000000000001','material','CI denied',100,auth.uid());
 raise exception 'supervisor cost insert allowed';
 exception when insufficient_privilege then null;
 end;
 begin
  perform public.boss_set_member_access('b1100000-0000-4000-8000-000000000004','管理員','owner',true);
  raise exception 'unexpected supervisor grant';
 exception when raise_exception then
  if sqlerrm not like '%僅老闆可設定權限%' then raise; end if;
 end;
 begin
  perform public.admin_purge_member_profile('b1100000-0000-4000-8000-000000000004','CI worker');
  raise exception 'unexpected supervisor purge';
 exception when raise_exception then
  if sqlerrm not like '%無權使用帳號管理%' then raise; end if;
 end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
do $$ begin
 if public.current_user_is_boss_like() or public.current_user_role() <> 'member' then raise exception 'worker escalated'; end if;
 begin
  perform public.boss_set_member_access('b1100000-0000-4000-8000-000000000004','管理員','owner',true);
  raise exception 'unexpected worker grant';
 exception when raise_exception then
  if sqlerrm not like '%僅老闆可設定權限%' then raise; end if;
 end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000005',true);
do $$ begin
 if exists(select 1 from public.case_operating_costs where id='e1100000-0000-4000-8000-000000000001') then raise exception 'cross-org cost exposed'; end if;
end $$;

select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
insert into public.cash_receipt_reports(id,organization_id,site_id,site_name,amount,status,reported_by,reported_by_name)
values('f1100000-0000-4000-8000-000000000001',public.current_user_org_id(),'c1100000-0000-4000-8000-000000000001','CI site A',100,'pending_confirm',auth.uid(),'CI owner');
do $$ begin
 if (public.review_cash_receipt_atomic('f1100000-0000-4000-8000-000000000001','confirm')).status <> 'confirmed' then raise exception 'owner self confirm failed'; end if;
 begin
 perform public.review_cash_receipt_atomic('f1100000-0000-4000-8000-000000000001','confirm');
 raise exception 'duplicate succeeded';
 exception when raise_exception then if sqlerrm not like '%收款已處理%' then raise; end if;
 end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000002',true);
insert into public.cash_receipt_reports(id,organization_id,site_id,site_name,amount,status,reported_by,reported_by_name)
values('f1100000-0000-4000-8000-000000000002',public.current_user_org_id(),'c1100000-0000-4000-8000-000000000001','CI site A',200,'pending_confirm',auth.uid(),'CI manager');
do $$ begin
 if (public.review_cash_receipt_atomic('f1100000-0000-4000-8000-000000000002','confirm')).site_sequence_no <> 2 then raise exception 'delegate sequence failed'; end if;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
do $$ begin
 begin
 perform public.review_cash_receipt_atomic('f1100000-0000-4000-8000-000000000001','confirm');
 raise exception 'worker succeeded';
 exception when raise_exception then if sqlerrm not like '%僅管理員%' then raise; end if;
 end;
end $$;

select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000002',true);
do $$ begin
 begin
 update public.cash_receipt_reports set site_sequence_no=99 where id='f1100000-0000-4000-8000-000000000002';
 raise exception 'direct sequence update allowed';
 exception when insufficient_privilege then null;
 end;
 if (public.review_cash_receipt_atomic('f1100000-0000-4000-8000-000000000002','cancel')).status <> 'cancelled' then raise exception 'confirmed cancellation failed'; end if;
end $$;

reset role;
insert into public.profiles(id,organization_id,name,role,access_template) values
('b1100000-0000-4000-8000-000000000006','a1100000-0000-4000-8000-000000000002','CI other owner','employee','owner');
set local role authenticated;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000006',true);
do $$ begin
 begin
 perform public.review_cash_receipt_atomic('f1100000-0000-4000-8000-000000000001','cancel');
 raise exception 'cross org manager RPC succeeded';
 exception when raise_exception then if sqlerrm not like '%找不到收款回報%' then raise; end if;
 end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000003',true);
do $$ begin
 begin
 perform public.review_cash_receipt_atomic('f1100000-0000-4000-8000-000000000001','cancel');
 raise exception 'supervisor RPC succeeded';
 exception when raise_exception then if sqlerrm not like '%僅管理員%' then raise; end if;
 end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
insert into public.cash_receipt_reports(id,organization_id,site_id,site_name,amount,status,reported_by,reported_by_name)
values('f1100000-0000-4000-8000-000000000003',public.current_user_org_id(),'c1100000-0000-4000-8000-000000000001','CI site A',300,'pending_confirm',auth.uid(),'CI owner');
do $$ declare r public.cash_receipt_reports; begin
 r:=public.review_cash_receipt_atomic('f1100000-0000-4000-8000-000000000003','return','CI return reason');
 if r.status <> 'returned' or r.confirm_note <> 'CI return reason' or r.site_sequence_no is not null then raise exception 'return state mismatch'; end if;
 if not exists(select 1 from public.audit_logs where target_id=r.id::text and action='receipt.return') then raise exception 'return audit missing'; end if;
 r:=public.review_cash_receipt_atomic(r.id,'confirm');
 if r.site_sequence_no <> 3 then raise exception 'cancelled sequence was reused'; end if;
 begin
 update public.cash_receipt_reports set site_id=null where id=r.id;
 raise exception 'historical site unlink succeeded';
 exception when raise_exception then if sqlerrm not like '%歷史收款工地不得變更%' then raise; end if;
 end;
end $$;

select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
insert into public.salary_entries(organization_id,user_id,user_name,period_year,period_month,entry_date,category,amount,title,status,created_by) values(public.current_user_org_id(),'b1100000-0000-4000-8000-000000000004','CI worker',2026,11,'2026-11-01','base',1000,'CI wage','pending',auth.uid());
do $$ declare s public.salary_statements; begin
 begin
 perform public.confirm_salary_statement('b1100000-0000-4000-8000-000000000004',2026,11);
 raise exception 'pending statement confirmed';
 exception when raise_exception then if sqlerrm not like '%仍有待確認薪資%' then raise; end if;
 end;
 update public.salary_entries set status='confirmed' where user_id='b1100000-0000-4000-8000-000000000004';
 s:=public.confirm_salary_statement('b1100000-0000-4000-8000-000000000004',2026,11);
 if s.version<>1 or s.status<>'confirmed' then raise exception 'statement confirmation failed'; end if;
 perform set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
 if exists(select 1 from public.salary_statements where id=s.id) then raise exception 'unreleased statement exposed'; end if;
 perform set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000002',true);
 s:=public.release_salary_statement(s.id);
 if s.status<>'released' then raise exception 'delegate release failed'; end if;
 begin
 update public.salary_statements set entries='[]' where id=s.id;
 raise exception 'direct snapshot update allowed';
 exception when insufficient_privilege then null;
 end;
 perform public.correct_salary_entry_atomic((select id from public.salary_entries where user_id=s.employee_id),1200,null,null,false,'CI salary correction',(select updated_at from public.salary_entries where user_id=s.employee_id));
 if (select entries->0->>'amount' from public.salary_statements where id=s.id) <> '1000' then raise exception 'snapshot changed'; end if;
 if (public.confirm_salary_statement(s.employee_id,2026,11)).version<>2 then raise exception 'version not incremented'; end if;
 if (select count(*) from public.audit_logs where target_type='salary_statement' and target_id=s.id::text and action in ('salary_statement.confirm','salary_statement.release'))<>2 then raise exception 'salary audit missing'; end if;
 declare v2 public.salary_statements; begin
 v2:=public.confirm_salary_statement(s.employee_id,2026,11);
 perform public.correct_salary_entry_atomic((select id from public.salary_entries where user_id=s.employee_id),1300,null,null,false,'CI salary correction',(select updated_at from public.salary_entries where user_id=s.employee_id));
 begin
 perform public.release_salary_statement(v2.id);
 raise exception 'stale statement released';
 exception when raise_exception then if sqlerrm not like '%薪資資料已變更%' then raise; end if;
 end;
 if (select status from public.salary_statements where id=v2.id)<>'confirmed' then raise exception 'stale state changed'; end if;
 end;
 perform set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
 if (select count(*) from public.salary_statements)<>1 then raise exception 'released visibility mismatch'; end if;
 perform set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000006',true);
 if exists(select 1 from public.salary_statements) then raise exception 'cross org snapshot exposed'; end if;
 begin
 perform public.release_salary_statement(s.id);
 raise exception 'cross org release succeeded';
 exception when raise_exception then if sqlerrm not like '%找不到薪資單%' then raise; end if;
 end;
end $$;

select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
update public.cash_receipt_reports set quotation_id='d1100000-0000-4000-8000-000000000001' where id='f1100000-0000-4000-8000-000000000001';
do $$ declare l public.receipt_payment_links; begin
 l:=public.link_receipt_payment('f1100000-0000-4000-8000-000000000001',null,'cash');
 if (public.link_receipt_payment(l.receipt_id)).payment_id<>l.payment_id then raise exception 'link not idempotent'; end if;
 if (select amount from public.customer_payments where id=l.payment_id)<>100 then raise exception 'linked amount mismatch'; end if;
 if (select count(*) from public.audit_logs where action='receipt.link_payment' and target_id=l.receipt_id::text)<>1 then raise exception 'link audit mismatch'; end if;
 begin
 perform public.review_cash_receipt_atomic(l.receipt_id,'cancel');
 raise exception 'linked receipt cancelled independently';
 exception when raise_exception then if sqlerrm not like '%已關聯收款須由整合流程%' then raise; end if;
 end;
 begin
 update public.customer_payments set amount=999 where id=l.payment_id;
 raise exception 'linked payment changed independently';
 exception when raise_exception then if sqlerrm not like '%已關聯款項須由整合流程%' then raise; end if;
 end;
 perform set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000006',true);
 begin
 perform public.link_receipt_payment(l.receipt_id);
 raise exception 'cross-org link allowed';
 exception when raise_exception then if sqlerrm not like '%找不到收款回報%' then raise; end if;
 end;
 perform set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
 begin
 perform public.link_receipt_payment(l.receipt_id);
 raise exception 'worker link allowed';
 exception when raise_exception then if sqlerrm not like '%僅管理員%' then raise; end if;
 end;
end $$;
-- An allocated accounting payment must remain linked to its issued billing document.
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
insert into public.billing_milestones(organization_id,quotation_id,code,title,planned_amount,created_by)
values(public.current_user_org_id(),'d1100000-0000-4000-8000-000000000001','CI-LINK','CI linked billing',100,auth.uid());
insert into public.billing_documents(organization_id,quotation_id,milestone_id,document_number,title,status,tax_mode,amount_before_tax,amount_after_tax,created_by)
select public.current_user_org_id(),m.quotation_id,m.id,'CI-LINK-DOC','CI linked billing','issued','zero',100,100,auth.uid()
from public.billing_milestones m where m.code='CI-LINK';
insert into public.payment_allocations(organization_id,payment_id,billing_document_id,amount,created_by)
select l.organization_id,l.payment_id,b.id,50,auth.uid()
from public.receipt_payment_links l join public.billing_documents b on b.document_number='CI-LINK-DOC'
where l.receipt_id='f1100000-0000-4000-8000-000000000001';
do $$ begin
 begin
  perform public.void_linked_receipt_payment('f1100000-0000-4000-8000-000000000001','CI allocated');
  raise exception 'allocated payment void succeeded';
 exception when raise_exception then
  if sqlerrm not like '%已有請款分配或退款%' then raise; end if;
 end;
end $$;
delete from public.payment_allocations where billing_document_id in
 (select id from public.billing_documents where document_number='CI-LINK-DOC');

-- Linked receipt/payment cannot diverge. An existing refund blocks atomic void.
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
insert into public.customer_refunds(organization_id,quotation_id,payment_id,refund_number,amount,method,reason,created_by)
select l.organization_id,r.quotation_id,l.payment_id,'CI-REF-LINK',10,'cash','CI refund',auth.uid()
from public.receipt_payment_links l join public.cash_receipt_reports r on r.id=l.receipt_id
where l.receipt_id='f1100000-0000-4000-8000-000000000001';
do $$ begin
 begin
  perform public.void_linked_receipt_payment('f1100000-0000-4000-8000-000000000001','CI test');
  raise exception 'refunded payment void succeeded';
 exception when raise_exception then
  if sqlerrm not like '%已有請款分配或退款%' then raise; end if;
 end;
 if (select r.status from public.cash_receipt_reports r where r.id='f1100000-0000-4000-8000-000000000001')<>'confirmed'
 then raise exception 'receipt changed after rejected void'; end if;
end $$;
delete from public.customer_refunds where refund_number='CI-REF-LINK';
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
do $$ begin
 begin
  perform public.void_linked_receipt_payment('f1100000-0000-4000-8000-000000000001','worker');
  raise exception 'worker void succeeded';
 exception when raise_exception then if sqlerrm not like '%僅管理員%' then raise; end if;
 end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
do $$ declare l public.receipt_payment_links; begin
 l:=public.void_linked_receipt_payment('f1100000-0000-4000-8000-000000000001','CI correction');
 if (select status from public.cash_receipt_reports where id=l.receipt_id)<>'cancelled'
   or (select status from public.customer_payments where id=l.payment_id)<>'void'
 then raise exception 'atomic void state mismatch'; end if;
 perform public.void_linked_receipt_payment(l.receipt_id,'CI duplicate');
 if (select count(*) from public.audit_logs where action='receipt_payment.void' and target_id=l.receipt_id::text)<>1
 then raise exception 'duplicate void audit'; end if;
end $$;


-- Formal and void document history is immutable; late dependencies must fail.
do $$ declare d uuid; p uuid; q uuid; begin
 select id,quotation_id into d,q from public.billing_documents where document_number='CI-LINK-DOC';
 select payment_id into p from public.receipt_payment_links where receipt_id='f1100000-0000-4000-8000-000000000001';
 begin
  update public.billing_documents set title='changed' where id=d;
  raise exception 'issued document changed';
 exception when raise_exception then if sqlerrm not like '%正式請款文件內容不可修改%' then raise; end if; end;
 begin
  insert into public.customer_refunds(organization_id,quotation_id,payment_id,refund_number,amount,method,reason,created_by)
  values(public.current_user_org_id(),q,p,'CI-LATE-REFUND',1,'cash','CI late refund',auth.uid());
  raise exception 'void payment refund allowed';
 exception when raise_exception then if sqlerrm not like '%僅有效收款%' then raise; end if; end;
 update public.billing_documents set status='void' where id=d;
 if not exists(select 1 from public.billing_documents where id=d and voided_at is not null and voided_by=auth.uid()) then raise exception 'void metadata missing'; end if;
 begin
  delete from public.billing_documents where id=d;
  raise exception 'void document deleted';
 exception when raise_exception then if sqlerrm not like '%正式或作廢請款文件不可刪除%' then raise; end if; end;
end $$;


-- Employee advance settlement must be atomic and independently cancellable.
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
insert into public.employee_advances(id,organization_id,employee_id,employee_name,site_id,item,amount,status) values
('f1200000-0000-4000-8000-000000000001',public.current_user_org_id(),auth.uid(),'CI worker','c1100000-0000-4000-8000-000000000001','CI advance A',100,'open'),
('f1200000-0000-4000-8000-000000000002',public.current_user_org_id(),auth.uid(),'CI worker','c1100000-0000-4000-8000-000000000001','CI advance B',200,'open');
do $$ begin
 begin
  perform public.settle_employee_advances_atomic(array['f1200000-0000-4000-8000-000000000001'::uuid]);
  raise exception 'worker settlement allowed';
 exception when raise_exception then if sqlerrm not like '%僅管理員可核銷代墊%' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000002',true);
do $$ declare ids uuid[]; e1 uuid; e2 uuid; begin
 begin
  perform public.settle_employee_advances_atomic(array['f1200000-0000-4000-8000-000000000001'::uuid,'f1200000-0000-4000-8000-000000000002'::uuid]);
  raise exception 'multi settlement allowed';
 exception when raise_exception then if sqlerrm not like '%請逐筆核銷代墊%' then raise; end if; end;
 if (select count(*) from public.employee_advances where id in ('f1200000-0000-4000-8000-000000000001','f1200000-0000-4000-8000-000000000002') and status='open')<>2 then raise exception 'multi request changed advances'; end if;
 ids:=public.settle_employee_advances_atomic(array['f1200000-0000-4000-8000-000000000001'::uuid]);
 if cardinality(ids)<>1 then raise exception 'single settlement expense required'; end if;
 if (select status from public.employee_advances where id='f1200000-0000-4000-8000-000000000002')<>'open' then raise exception 'unselected advance was settled'; end if;
 ids:=public.settle_employee_advances_atomic(array['f1200000-0000-4000-8000-000000000002'::uuid]);
 if cardinality(ids)<>1 then raise exception 'second settlement expense required'; end if;
 select expense_report_id into e1 from public.employee_advances where id='f1200000-0000-4000-8000-000000000001';
 select expense_report_id into e2 from public.employee_advances where id='f1200000-0000-4000-8000-000000000002';
 if e1 is null or e2 is null or e1=e2 then raise exception 'independent links missing'; end if;
 begin
  perform public.settle_employee_advances_atomic(array['f1200000-0000-4000-8000-000000000001'::uuid]);
  raise exception 'duplicate settlement allowed';
 exception when raise_exception then if sqlerrm not like '%代墊已核銷%' then raise; end if; end;
 begin
  update public.expense_reports set status='cancelled' where id=e1;
  raise exception 'direct expense cancellation allowed';
 exception when raise_exception then if sqlerrm not like '%請先透過代墊取消核銷%' then raise; end if; end;
 perform public.cancel_employee_advance_atomic('f1200000-0000-4000-8000-000000000001');
 if (select status from public.expense_reports where id=e1)<>'cancelled' or (select status from public.expense_reports where id=e2)<>'confirmed' then raise exception 'independent cancellation failed'; end if;
end $$;


-- Below-threshold self confirmation remains valid; threshold and above require review.
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
do $$ begin
 insert into public.expense_reports(organization_id,site_name,item,amount,status,reported_by,reported_by_name,reviewed_by,reviewed_at)
 values(public.current_user_org_id(),'CI','CI small expense',100,'confirmed',auth.uid(),'CI worker',auth.uid(),now());
 begin
  insert into public.expense_reports(organization_id,site_name,item,amount,status,reported_by,reported_by_name,reviewed_by,reviewed_at)
  values(public.current_user_org_id(),'CI','CI threshold expense',3000,'confirmed',auth.uid(),'CI worker',auth.uid(),now());
  raise exception 'threshold bypass';
 exception when insufficient_privilege then null; end;
 insert into public.expense_reports(organization_id,site_name,item,amount,status,reported_by,reported_by_name)
 values(public.current_user_org_id(),'CI','CI large expense',4000,'pending_review',auth.uid(),'CI worker');
 update public.expense_reports set status='confirmed' where item='CI large expense';
 if found then raise exception 'worker approved pending expense'; end if;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000003',true);
do $$ begin
 update public.expense_reports set status='confirmed' where item='CI large expense';
 if found then raise exception 'supervisor approved pending expense'; end if;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000002',true);
do $$ begin
 update public.expense_reports set status='confirmed',reviewed_by=auth.uid(),reviewed_at=now() where item='CI large expense';
 if not found then raise exception 'delegated owner approval denied'; end if;
end $$;


-- Correction submission is deduplicated; only the approval RPC may approve.
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
insert into public.attendance_corrections(id,organization_id,user_id,client_operation_id,proposed_clock_in_at,proposed_clock_out_at,reason,status)
values('f1300000-0000-4000-8000-000000000001',public.current_user_org_id(),auth.uid(),'f1300000-0000-4000-8000-000000000002','2026-11-10 08:00:00+08','2026-11-10 17:00:00+08','CI missed punch','pending');
do $$ begin
 begin
  insert into public.attendance_corrections(organization_id,user_id,client_operation_id,proposed_clock_in_at,reason,status)
  values(public.current_user_org_id(),auth.uid(),'f1300000-0000-4000-8000-000000000002','2026-11-10 08:00:00+08','CI duplicate','pending');
  raise exception 'duplicate correction allowed';
 exception when unique_violation then null; end;
 begin
  perform public.approve_attendance_correction_atomic('f1300000-0000-4000-8000-000000000001');
  raise exception 'worker approval allowed';
 exception when raise_exception then if sqlerrm not like '%無權核准補打卡%' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000002',true);
do $$ begin
 begin
  update public.attendance_corrections set status='approved',reviewed_by=auth.uid(),reviewed_at=now() where id='f1300000-0000-4000-8000-000000000001';
  raise exception 'direct approval allowed';
 exception when insufficient_privilege then null; end;
 if (public.approve_attendance_correction_atomic('f1300000-0000-4000-8000-000000000001')).status<>'approved' then raise exception 'approval RPC failed'; end if;
 begin
  perform public.approve_attendance_correction_atomic('f1300000-0000-4000-8000-000000000001');
  raise exception 'duplicate approval allowed';
 exception when raise_exception then if sqlerrm not like '%已處理%' then raise; end if; end;
 if (select count(*) from public.attendance where user_id='b1100000-0000-4000-8000-000000000004' and clock_in_at='2026-11-10 08:00:00+08')<>1 then raise exception 'duplicate attendance created'; end if;
end $$;


-- Location check-ins use the authenticated user's current open Taipei-day shift.
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
insert into public.attendance(id,organization_id,user_id,clock_in_at,status,job_type)
values('f1400000-0000-4000-8000-000000000001',public.current_user_org_id(),auth.uid(),now(),'clocked_in','project');
do $$ begin
 insert into public.location_checkins(organization_id,user_id,attendance_id,recorded_at,source,latitude,longitude,label)
 values(public.current_user_org_id(),auth.uid(),'f1400000-0000-4000-8000-000000000001',now(),'web_gps',25.03,121.56,'CI location');
 begin
  insert into public.location_checkins(organization_id,user_id,attendance_id,recorded_at,source,latitude,longitude,label)
  values(public.current_user_org_id(),auth.uid(),'f1400000-0000-4000-8000-000000000001',now(),'line_location',25.03,121.56,'CI duplicate');
  raise exception 'duplicate GPS allowed';
 exception when raise_exception then if sqlerrm not like '%短時間內已有相同定位紀錄%' then raise; end if; end;
 begin
  insert into public.location_checkins(organization_id,user_id,attendance_id,recorded_at,source,latitude,longitude,label)
  values(public.current_user_org_id(),auth.uid(),'f1400000-0000-4000-8000-000000000001',now(),'web_gps',91,121.56,'CI invalid');
  raise exception 'invalid coordinates allowed';
 exception when raise_exception then if sqlerrm not like '%定位座標無效%' then raise; end if; end;
 begin
  insert into public.location_checkins(organization_id,user_id,recorded_at,source,label)
  values(public.current_user_org_id(),auth.uid(),now(),'manual','CI no shift');
  raise exception 'missing shift allowed';
 exception when raise_exception then if sqlerrm not like '%請先上班打卡%' then raise; end if; end;
 begin
  insert into public.location_checkins(organization_id,user_id,attendance_id,recorded_at,source,label)
  values(public.current_user_org_id(),auth.uid(),'f1400000-0000-4000-8000-000000000001',now()+interval '1 hour','manual','CI future');
  raise exception 'future location allowed';
 exception when raise_exception then if sqlerrm not like '%地點時間不屬於目前班次%' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
do $$ begin
 begin
  insert into public.location_checkins(organization_id,user_id,attendance_id,recorded_at,source,label)
  values(public.current_user_org_id(),auth.uid(),'f1400000-0000-4000-8000-000000000001',now(),'manual','CI other shift');
  raise exception 'other user shift allowed';
 exception when raise_exception then if sqlerrm not like '%施工地點與出勤班次不一致%' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
update public.attendance set status='clocked_out',clock_out_at=now() where id='f1400000-0000-4000-8000-000000000001';
do $$ begin
 begin
  insert into public.location_checkins(organization_id,user_id,attendance_id,recorded_at,source,label)
  values(public.current_user_org_id(),auth.uid(),'f1400000-0000-4000-8000-000000000001',now(),'manual','CI closed shift');
  raise exception 'closed shift location allowed';
 exception when raise_exception then if sqlerrm not like '%請先上班打卡%' then raise; end if; end;
end $$;


select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
do $storage_test$
declare own_path text := 'a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/receipt-ci.jpg';
 other_path text := 'a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000003/receipt-ci.jpg';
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
 values(public.current_user_org_id(),auth.uid(),'c1100000-0000-4000-8000-000000000001',own_path,'app-receipt','linked');
 insert into public.expense_reports(organization_id,site_id,site_name,item,amount,receipt_photo_path,status,reported_by,reported_by_name)
 values(public.current_user_org_id(),'c1100000-0000-4000-8000-000000000001','CI site A','CI linked receipt',50,own_path,'pending_review',auth.uid(),'CI worker');
 delete from storage.objects where bucket_id='site-photos' and name=own_path;
 if found then raise exception 'linked evidence deletion allowed'; end if;
end $storage_test$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000003',true);
do $storage_test$
begin
 if exists(select 1 from storage.objects where name='a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/receipt-ci.jpg') then raise exception 'other staff receipt visible'; end if;
end $storage_test$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
do $storage_test$
begin
 if not exists(select 1 from storage.objects where name='a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/receipt-ci.jpg') then raise exception 'manager receipt read blocked'; end if;
 update storage.objects set name=name||'.renamed' where bucket_id='site-photos' and name='a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/receipt-ci.jpg';
 if found then raise exception 'manager evidence rename allowed'; end if;

 delete from storage.objects where name='a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/receipt-ci.jpg';
 if found then raise exception 'manager deleted linked evidence'; end if;
end $storage_test$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000005',true);
do $storage_test$
begin
 if exists(select 1 from storage.objects where name='a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/receipt-ci.jpg') then raise exception 'cross-org storage read allowed'; end if;
end $storage_test$;
-- Legacy LINE financial evidence has no receipt filename prefix.
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
do $legacy$
declare path text := 'a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/legacy-line-ci.jpg';
begin
 insert into storage.objects(bucket_id,name) values('site-photos',path);
 insert into public.photo_uploads(organization_id,uploaded_by,site_id,storage_path,source,status)
 values(public.current_user_org_id(),auth.uid(),'c1100000-0000-4000-8000-000000000001',path,'line','linked');
 insert into public.expense_reports(organization_id,site_id,site_name,item,amount,receipt_photo_path,status,reported_by,reported_by_name)
 values(public.current_user_org_id(),'c1100000-0000-4000-8000-000000000001','CI site A','CI legacy evidence',50,path,'pending_review',auth.uid(),'CI worker');
 if not exists(select 1 from storage.objects where name=path) or not exists(select 1 from public.photo_uploads where storage_path=path) then raise exception 'legacy owner read blocked'; end if;
 delete from storage.objects where name=path;
 if found then raise exception 'legacy evidence deletion allowed'; end if;
 delete from public.photo_uploads where storage_path=path;
 if found then raise exception 'legacy metadata deletion allowed'; end if;
end $legacy$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000003',true);
do $legacy$
declare path text := 'a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/legacy-line-ci.jpg';
begin
 if exists(select 1 from storage.objects where name=path) or exists(select 1 from public.photo_uploads where storage_path=path) then raise exception 'legacy evidence exposed to other staff'; end if;
end $legacy$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
do $legacy$
declare path text := 'a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/legacy-line-ci.jpg';
begin
 if not exists(select 1 from storage.objects where name=path) or not exists(select 1 from public.photo_uploads where storage_path=path) then raise exception 'legacy manager read blocked'; end if;
 delete from storage.objects where name=path;
 if found then raise exception 'manager deleted legacy evidence'; end if;
end $legacy$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000005',true);
do $legacy$
declare path text := 'a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/legacy-line-ci.jpg';
begin
 if exists(select 1 from storage.objects where name=path) or exists(select 1 from public.photo_uploads where storage_path=path) then raise exception 'legacy evidence exposed across organizations'; end if;
end $legacy$;

-- Verify construction photo permissions for assigned worker and supervisor.
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
select public.set_site_members_atomic('c1100000-0000-4000-8000-000000000001',array['b1100000-0000-4000-8000-000000000004'::uuid]);
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
do $$ declare p text := 'a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/construction-ci.jpg'; begin
 insert into storage.objects(bucket_id,name) values('site-photos',p);
 insert into public.photo_uploads(organization_id,uploaded_by,site_id,storage_path,source,status)
 values(public.current_user_org_id(),auth.uid(),'c1100000-0000-4000-8000-000000000001',p,'app','linked');
 if not exists(select 1 from storage.objects where name=p) then raise exception 'assigned worker photo invisible'; end if;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000003',true);
do $$ begin
 if not exists(select 1 from storage.objects where name='a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/construction-ci.jpg') then raise exception 'supervisor construction photo invisible'; end if;
 delete from storage.objects where name='a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/construction-ci.jpg';
 if found then raise exception 'supervisor deleted another uploader photo'; end if;
end $$;

-- Site deletion: confirmed full purge and limited empty-site routes only.
reset role;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
insert into public.sites(id,organization_id,name) values
 ('c1100000-0000-4000-8000-000000000011','a1100000-0000-4000-8000-000000000001','CI rename site'),
 ('c1100000-0000-4000-8000-000000000012','a1100000-0000-4000-8000-000000000001','CI empty site'),
 ('c1100000-0000-4000-8000-000000000013','a1100000-0000-4000-8000-000000000002','CI outside site');
insert into public.expense_reports(id,organization_id,site_id,site_name,item,amount,status,reported_by,reported_by_name)
 values('f1100000-0000-4000-8000-000000000011','a1100000-0000-4000-8000-000000000001','c1100000-0000-4000-8000-000000000011','CI original snapshot','CI expense',50,'pending_review',auth.uid(),'CI owner');
insert into public.quotations(id,organization_id,project_id,title,tax_mode,workflow_status,quote_number,created_by)
 values('d1100000-0000-4000-8000-000000000011','a1100000-0000-4000-8000-000000000001','c1100000-0000-4000-8000-000000000011','CI draft','exclusive','editing','CI-DELETE-DRAFT',auth.uid());
-- Old names and customer/address snapshots must survive site identity edits.
insert into public.cash_receipt_reports(id,organization_id,site_id,site_name,amount,status,reported_by,reported_by_name)
 values('f1100000-0000-4000-8000-000000000012','a1100000-0000-4000-8000-000000000001','c1100000-0000-4000-8000-000000000011','CI receipt snapshot',60,'pending_confirm',auth.uid(),'CI owner');
update public.quotations set customer_name='CI old customer',site_address='CI old address' where id='d1100000-0000-4000-8000-000000000011';
update public.sites set name='CI renamed site',customer_name='CI new customer',address='CI new address' where id='c1100000-0000-4000-8000-000000000011';
do $$ begin
 if not exists(select 1 from public.expense_reports where id='f1100000-0000-4000-8000-000000000011' and site_name='CI original snapshot') then raise exception 'rename changed expense history'; end if;
 if not exists(select 1 from public.cash_receipt_reports where id='f1100000-0000-4000-8000-000000000012' and site_name='CI receipt snapshot') then raise exception 'rename changed receipt history'; end if;
 if not exists(select 1 from public.quotations where id='d1100000-0000-4000-8000-000000000011' and customer_name='CI old customer' and site_address='CI old address') then raise exception 'rename changed quote snapshot'; end if;
end $$;
-- Unknown FK must reject full purge without touching business data.
-- The disposable table exists only within this test transaction.
create table public.ci_site_delete_restrict(site_id uuid references public.sites(id) on delete restrict);
insert into public.ci_site_delete_restrict values('c1100000-0000-4000-8000-000000000011');
-- No unauthenticated access or direct table deletion.
do $$ begin
 if has_function_privilege('anon','public.delete_site_atomic(uuid)','execute') or has_function_privilege('authenticated','public.delete_site_atomic(uuid)','execute') or has_function_privilege('service_role','public.delete_site_atomic(uuid)','execute') then raise exception 'retired delete RPC exposed'; end if;
 if has_table_privilege('authenticated','public.sites','delete') then raise exception 'direct site delete still granted'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
do $$ begin
 begin perform public.delete_site_atomic('c1100000-0000-4000-8000-000000000012'); raise exception 'worker deleted site';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000003',true);
do $$ begin
 begin perform public.delete_site_atomic('c1100000-0000-4000-8000-000000000012'); raise exception 'supervisor deleted site';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000002',true);
do $$ declare sid uuid:='c1100000-0000-4000-8000-000000000011'; p jsonb; begin
 begin perform public.get_site_purge_inventory('c1100000-0000-4000-8000-000000000013'); raise exception 'cross org preview allowed'; exception when insufficient_privilege then null; end;
 begin perform public.delete_site_atomic(sid); raise exception 'retired RPC allowed'; exception when insufficient_privilege then null; end;
 p:=public.get_site_purge_inventory(sid);
 begin perform public.delete_site_permanently(sid,'CI renamed site',p); raise exception 'unknown FK unexpectedly accepted';
 exception when raise_exception then if sqlerrm not like '%尚未%' then raise; end if; end;
 if not exists(select 1 from public.sites where id=sid) then raise exception 'rollback lost site'; end if;
 if not exists(select 1 from public.expense_reports where id='f1100000-0000-4000-8000-000000000011' and site_id=sid and site_name='CI original snapshot') then raise exception 'rollback lost expense'; end if;
 if not exists(select 1 from public.cash_receipt_reports where id='f1100000-0000-4000-8000-000000000012' and site_id=sid and site_name='CI receipt snapshot') then raise exception 'rollback lost receipt'; end if;
 if not exists(select 1 from public.quotations where id='d1100000-0000-4000-8000-000000000011' and project_id=sid and deleted_at is null) then raise exception 'rollback lost quote'; end if;
 if exists(select 1 from public.audit_logs where target_id=sid::text and action='site.delete') then raise exception 'failed deletion audit falsely recorded'; end if;
end $$;
reset role;
drop table public.ci_site_delete_restrict;
set local role authenticated;
do $$ declare sid uuid:='c1100000-0000-4000-8000-000000000011'; begin
 if public.delete_site_permanently(sid,'CI renamed site',public.get_site_purge_inventory(sid))->>'site_id' is distinct from sid::text then raise exception 'full delete failed'; end if;
 if exists(select 1 from public.sites where id=sid)
 or exists(select 1 from public.expense_reports where id='f1100000-0000-4000-8000-000000000011')
 or exists(select 1 from public.quotations where id='d1100000-0000-4000-8000-000000000011')
 or exists(select 1 from public.cash_receipt_reports where id='f1100000-0000-4000-8000-000000000012') then raise exception 'exclusive rows survived'; end if;
 if not exists(select 1 from public.audit_logs where target_id=sid::text and action='site.delete') then raise exception 'delete audit missing'; end if;
end $$;
-- Per-user feature overrides permit empty-site deletion, not finance authority.
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000001',true);
select public.boss_set_member_access('b1100000-0000-4000-8000-000000000004','師傅','member',false,null,null,'{"site_delete":true}'::jsonb);
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
do $$ begin
 if public.current_user_is_boss_like() or not public.current_user_feature_enabled('site_delete') then raise exception 'individual delete authorization mismatch'; end if;
 begin perform public.get_site_purge_inventory('c1100000-0000-4000-8000-000000000012'); raise exception 'individual grant exposed finance'; exception when insufficient_privilege then null; end;
 begin perform public.get_empty_site_delete_preview('c1100000-0000-4000-8000-000000000001'); raise exception 'individual grant allowed nonempty site'; exception when insufficient_privilege then null; end;
 begin perform public.get_empty_site_delete_preview('c1100000-0000-4000-8000-000000000013'); raise exception 'individual cross org preview'; exception when insufficient_privilege then null; end;
 begin perform public.delete_empty_site_confirmed('c1100000-0000-4000-8000-000000000012','wrong',public.get_empty_site_delete_preview('c1100000-0000-4000-8000-000000000012')); raise exception 'wrong name accepted'; exception when raise_exception then if sqlerrm not like '%名稱確認不符%' then raise; end if; end;
 if public.delete_empty_site_confirmed('c1100000-0000-4000-8000-000000000012','CI empty site',public.get_empty_site_delete_preview('c1100000-0000-4000-8000-000000000012'))->>'site_id' is distinct from 'c1100000-0000-4000-8000-000000000012' then raise exception 'individual delete grant failed'; end if;
end $$;

-- Photo deletion intent: synthetic catalog rows only; no real Storage API in CI.
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
do $photo_delete$
declare
 p text := 'a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/ci-delete.jpg';
 pid uuid := 'f1900000-0000-4000-8000-000000000001';
 linked_id uuid := 'f1900000-0000-4000-8000-000000000002';
 linked_path text := 'a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/ci-linked.jpg';
 v_result jsonb;
begin
 insert into storage.objects(bucket_id,name) values('site-photos',p),('site-photos',linked_path);
 insert into public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status)
 values(pid,public.current_user_org_id(),auth.uid(),'c1100000-0000-4000-8000-000000000001',p,'app','linked'),
 (linked_id,public.current_user_org_id(),auth.uid(),'c1100000-0000-4000-8000-000000000001',linked_path,'app','linked');
 insert into public.construction_reports(organization_id,site_id,author_id,body,photo_upload_id)
 values(public.current_user_org_id(),'c1100000-0000-4000-8000-000000000001',auth.uid(),'CI historical report',linked_id);
 begin perform public.prepare_construction_photo_delete(array[linked_id]); raise exception 'linked report deletion allowed'; exception when insufficient_privilege then null; end;
 delete from storage.objects where name=p;
 if found then raise exception 'storage removal without intent allowed'; end if;
 delete from public.photo_uploads where id=pid;
 if found then raise exception 'metadata removal without confirmation allowed'; end if;
 v_result:=public.prepare_construction_photo_delete(array[pid]);
 if v_result->0->>'object_exists' is distinct from 'true' then raise exception 'prepare did not find object'; end if;
 begin perform public.confirm_construction_photo_delete(array[pid]); raise exception 'existing object confirmation allowed';
 exception when raise_exception then if sqlerrm not like '%尚未確認刪除%' then raise; end if; end;
 begin
  insert into public.construction_reports(organization_id,site_id,author_id,body,photo_upload_id)
  values(public.current_user_org_id(),'c1100000-0000-4000-8000-000000000001',auth.uid(),'CI late report',pid);
  raise exception 'new report linked to pending deletion';
 exception when raise_exception then if sqlerrm not like '%照片刪除確認中%' then raise; end if; end;
 delete from storage.objects where name=p;
 if not found then raise exception 'prepared storage removal denied'; end if;
 if not exists(select 1 from public.photo_uploads where id=pid and deletion_requested_at is not null) then raise exception 'interrupted metadata lost'; end if;
 v_result:=public.prepare_construction_photo_delete(array[pid]);
 if v_result->0->>'object_exists' is distinct from 'false' then raise exception 'manual reconciliation did not detect absence'; end if;
 if public.confirm_construction_photo_delete(array[pid])<>1 then raise exception 'confirmation failed'; end if;
 if exists(select 1 from public.photo_uploads where id=pid) then raise exception 'metadata still present'; end if;
end $photo_delete$;
reset role;
do $$ begin
 if not exists(select 1 from public.audit_logs where action='photo.delete' and target_id='f1900000-0000-4000-8000-000000000001') then raise exception 'photo deletion audit missing'; end if;
 if not exists(select 1 from public.photo_uploads where id='f1900000-0000-4000-8000-000000000002') then raise exception 'historical photo removed'; end if;
 if has_function_privilege('anon','public.prepare_construction_photo_delete(uuid[])','execute') or has_function_privilege('anon','public.confirm_construction_photo_delete(uuid[])','execute') then raise exception 'anonymous photo deletion RPC'; end if;
end $$;

-- LINE cancellation must never remove already submitted evidence, even if the
-- webhook did not finalize its draft and the photo is still marked pending.
select set_config('request.jwt.claim.sub','b1100000-0000-4000-8000-000000000004',true);
insert into storage.objects(bucket_id,name) values
('site-photos','a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/line-formal.jpg'),
('site-photos','a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/line-draft.jpg');
insert into public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status,batch_id) values
('f1910000-0000-4000-8000-000000000001',public.current_user_org_id(),auth.uid(),'c1100000-0000-4000-8000-000000000001','a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/line-formal.jpg','line','pending','f1920000-0000-4000-8000-000000000001'),
('f1910000-0000-4000-8000-000000000002',public.current_user_org_id(),auth.uid(),'c1100000-0000-4000-8000-000000000001','a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/line-draft.jpg','line','pending','f1920000-0000-4000-8000-000000000001');
insert into public.expense_reports(organization_id,site_id,site_name,item,amount,receipt_photo_path,status,reported_by,reported_by_name)
values(public.current_user_org_id(),'c1100000-0000-4000-8000-000000000001','CI site A','CI formal receipt',50,'a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/line-formal.jpg','pending_review',auth.uid(),'CI worker');
do $$ begin
 if has_function_privilege('authenticated','public.prepare_line_draft_media_delete(uuid,uuid,uuid)','execute') or has_function_privilege('anon','public.confirm_line_draft_media_delete(uuid,uuid,uuid,uuid[])','execute') then raise exception 'LINE cleanup exposed'; end if;
end $$;
set local role service_role;
do $line_delete$
declare
 org uuid := 'a1100000-0000-4000-8000-000000000001';
 usr uuid := 'b1100000-0000-4000-8000-000000000004';
 batch uuid := 'f1920000-0000-4000-8000-000000000001';
 pid uuid := 'f1910000-0000-4000-8000-000000000002';
 path text := 'a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/line-draft.jpg';
 v jsonb;
begin
 v:=public.prepare_line_draft_media_delete(org,usr,batch);
 if jsonb_array_length(v)<>1 or v->0->>'id' is distinct from pid::text then raise exception 'formal evidence included in delete list'; end if;
 begin
  update public.photo_uploads set status='linked' where id=pid;
  raise exception 'deleting draft linked';
 exception when raise_exception then if sqlerrm not like '%照片刪除確認中%' then raise; end if; end;
 begin
  insert into public.expense_reports(organization_id,site_id,site_name,item,amount,receipt_photo_path,status,reported_by,reported_by_name)
  values(org,'c1100000-0000-4000-8000-000000000001','CI site A','CI late link',50,path,'pending_review',usr,'CI worker');
  raise exception 'deleting draft attached to finance';
 exception when raise_exception then if sqlerrm not like '%帳務附件不存在或正在刪除%' then raise; end if; end;
 begin perform public.confirm_line_draft_media_delete(org,usr,batch,array[pid]); raise exception 'existing object confirmation allowed';
 exception when raise_exception then if sqlerrm not like '%草稿照片刪除未確認%' then raise; end if; end;
end $line_delete$;
reset role;
-- Simulated Storage API catalog effect in isolated PostgreSQL only.
delete from storage.objects where bucket_id='site-photos' and name='a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/line-draft.jpg';
set local role service_role;
do $$ begin
 if public.confirm_line_draft_media_delete('a1100000-0000-4000-8000-000000000001','b1100000-0000-4000-8000-000000000004','f1920000-0000-4000-8000-000000000001',array['f1910000-0000-4000-8000-000000000002'::uuid])<>1 then raise exception 'LINE confirm failed'; end if;
end $$;
reset role;
do $$ begin
 if not exists(select 1 from public.photo_uploads where id='f1910000-0000-4000-8000-000000000001') or not exists(select 1 from storage.objects where name='a1100000-0000-4000-8000-000000000001/b1100000-0000-4000-8000-000000000004/line-formal.jpg') then raise exception 'formal evidence lost'; end if;
 if exists(select 1 from public.photo_uploads where id='f1910000-0000-4000-8000-000000000002') or not exists(select 1 from public.audit_logs where action='photo.draft_delete' and target_id='f1910000-0000-4000-8000-000000000002') then raise exception 'LINE delete or audit incomplete'; end if;
end $$;
rollback;
