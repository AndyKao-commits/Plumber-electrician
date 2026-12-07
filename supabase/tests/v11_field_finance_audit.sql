begin;
insert into public.organizations(id,name) values('a2100000-0000-4000-8000-000000000001','CI audit'),('a2100000-0000-4000-8000-000000000002','CI outside');
insert into public.profiles(id,organization_id,name,role,access_template) values
('b2100000-0000-4000-8000-000000000001','a2100000-0000-4000-8000-000000000001','CI owner','boss','owner'),
('b2100000-0000-4000-8000-000000000002','a2100000-0000-4000-8000-000000000001','CI staff','employee','member'),
('b2100000-0000-4000-8000-000000000003','a2100000-0000-4000-8000-000000000001','CI supervisor','employee','admin'),
('b2100000-0000-4000-8000-000000000004','a2100000-0000-4000-8000-000000000001','CI delegate','employee','owner'),
('b2100000-0000-4000-8000-000000000005','a2100000-0000-4000-8000-000000000002','CI outside','employee','owner');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2100000-0000-4000-8000-000000000002',true);
insert into public.expense_reports(id,organization_id,item,amount,status,reported_by,reported_by_name)
 values('e2100000-0000-4000-8000-000000000001',public.current_user_org_id(),'CI expense',50,'pending_review',auth.uid(),'CI staff');
insert into public.cash_receipt_reports(id,organization_id,amount,status,reported_by,reported_by_name)
 values('e2100000-0000-4000-8000-000000000002',public.current_user_org_id(),75,'pending_confirm',auth.uid(),'CI staff');
insert into public.employee_advances(id,organization_id,employee_id,employee_name,item,amount,status)
 values('e2100000-0000-4000-8000-000000000003',public.current_user_org_id(),auth.uid(),'CI staff','CI advance',25,'open');
do $$ begin
 if exists(select 1 from public.audit_logs) then raise exception 'staff audit exposed'; end if;
 begin insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,result)
 values(public.current_user_org_id(),'fake','b2100000-0000-4000-8000-000000000001','CI owner','expense_report','fake','ok');
 raise exception 'actor impersonation allowed'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b2100000-0000-4000-8000-000000000003',true);
do $$ begin if exists(select 1 from public.audit_logs) then raise exception 'supervisor audit exposed'; end if; end $$;
select set_config('request.jwt.claim.sub','b2100000-0000-4000-8000-000000000005',true);
do $$ begin if exists(select 1 from public.audit_logs) then raise exception 'cross-org audit exposed'; end if; end $$;
select set_config('request.jwt.claim.sub','b2100000-0000-4000-8000-000000000004',true);
do $$ begin
 if (select count(*) from public.audit_logs where action in ('expense.create','receipt.create','advance.create'))<>3 then raise exception 'create audit missing'; end if;
end $$;
select set_config('request.jwt.claim.sub','b2100000-0000-4000-8000-000000000001',true);
update public.expense_reports set status='confirmed',reviewed_by=auth.uid(),reviewed_at=now() where id='e2100000-0000-4000-8000-000000000001';
select public.settle_employee_advances_atomic(array['e2100000-0000-4000-8000-000000000003'::uuid]);
select public.cancel_employee_advance_atomic('e2100000-0000-4000-8000-000000000003');
do $$ begin
 if (select count(*) from public.audit_logs where action='advance.settle' and target_id='e2100000-0000-4000-8000-000000000003')<>1 then raise exception 'settlement audit missing'; end if;
 if (select count(*) from public.audit_logs where action='advance.cancel' and target_id='e2100000-0000-4000-8000-000000000003')<>1 then raise exception 'cancellation audit missing'; end if;
 if (select count(*) from public.audit_logs where action='expense.confirm' and target_id='e2100000-0000-4000-8000-000000000001')<>1 then raise exception 'review audit missing'; end if;
end $$;
reset role;
create function pg_temp.fail_ci_field_audit() returns trigger language plpgsql as $f$ begin
 if new.action='expense.create' and new.organization_id='a2100000-0000-4000-8000-000000000001' then raise exception 'CI late audit failure' using errcode='23514'; end if;
 return new;
end $f$;
create trigger ci_fail_field_audit before insert on public.audit_logs for each row execute function pg_temp.fail_ci_field_audit();
set local role authenticated;
select set_config('request.jwt.claim.sub','b2100000-0000-4000-8000-000000000002',true);
do $$ begin
 begin
 insert into public.expense_reports(id,organization_id,item,amount,status,reported_by,reported_by_name)
 values('e2100000-0000-4000-8000-000000000004',public.current_user_org_id(),'CI failed',50,'pending_review',auth.uid(),'CI staff');
 raise exception 'audit failure ignored'; exception when check_violation then null; end;
 if exists(select 1 from public.expense_reports where id='e2100000-0000-4000-8000-000000000004') then raise exception 'expense survived audit failure'; end if;
end $$;
reset role;
rollback;
