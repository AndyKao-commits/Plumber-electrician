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
 perform public.cancel_employee_advance_atomic('d0000000-0000-4000-8000-000000000001');
 if not exists(select 1 from public.employee_advances where id='d0000000-0000-4000-8000-000000000001' and status='cancelled') then raise exception 'advance cancellation failed'; end if;
 if not exists(select 1 from public.expense_reports where id=first_expense and status='cancelled') then raise exception 'linked expense cancellation failed'; end if;
 if not exists(select 1 from public.employee_advances where id='d0000000-0000-4000-8000-000000000002' and status='settled') or not exists(select 1 from public.expense_reports where id=second_expense and status='confirmed') then raise exception 'independent settlement was incorrectly cancelled'; end if;
end $$;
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
