begin;
insert into public.organizations(id,name) values('a2200000-0000-4000-8000-000000000001','CI correction'),('a2200000-0000-4000-8000-000000000002','CI outside');
insert into public.profiles(id,organization_id,name,role,access_template) values
('b2200000-0000-4000-8000-000000000001','a2200000-0000-4000-8000-000000000001','CI owner','boss','owner'),
('b2200000-0000-4000-8000-000000000002','a2200000-0000-4000-8000-000000000001','CI staff','employee','member'),
('b2200000-0000-4000-8000-000000000003','a2200000-0000-4000-8000-000000000002','CI outside','employee','member');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000001',true);
select public.upsert_employee_pay_setting_atomic('b2200000-0000-4000-8000-000000000002','daily',2000,'2026-12-01',null);
insert into public.salary_entries(id,organization_id,user_id,user_name,period_year,period_month,entry_date,category,amount,title,status,created_by)
values('e2200000-0000-4000-8000-000000000001',public.current_user_org_id(),'b2200000-0000-4000-8000-000000000002','CI staff',2026,12,'2026-12-01','base',1000,'CI salary','confirmed',auth.uid());
do $$ begin
 if not exists(select 1 from public.profiles where id='b2200000-0000-4000-8000-000000000002' and pay_type='daily') then raise exception 'pay type sync failed'; end if;
 begin perform public.upsert_employee_pay_setting_atomic('b2200000-0000-4000-8000-000000000003','daily',2000,'2026-12-01',null); raise exception 'cross org pay setting accepted'; exception when insufficient_privilege then null; end;
 begin update public.salary_entries set amount=2000 where id='e2200000-0000-4000-8000-000000000001'; raise exception 'direct correction accepted'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000002',true);
do $$ begin
 begin perform public.upsert_employee_pay_setting_atomic(auth.uid(),'monthly',10000,'2026-12-01',null); raise exception 'staff pay setting accepted'; exception when insufficient_privilege then null; end;
 begin perform public.correct_salary_entry_atomic('e2200000-0000-4000-8000-000000000001',2000,null,null,false,'CI unauthorized',now()); raise exception 'staff correction accepted'; exception when insufficient_privilege then null; end;
end $$;
reset role;
create function pg_temp.fail_ci_salary_correction() returns trigger language plpgsql as $f$ begin
 if new.salary_entry_id='e2200000-0000-4000-8000-000000000001' then raise exception 'CI late correction failure' using errcode='23514'; end if;
 return new;
end $f$;
create trigger ci_fail_salary_correction before insert on public.salary_entry_corrections for each row execute function pg_temp.fail_ci_salary_correction();
create function pg_temp.fail_ci_salary_setting() returns trigger language plpgsql as $f$ begin
 if new.action='salary.setting' and new.organization_id='a2200000-0000-4000-8000-000000000001' then raise exception 'CI late setting audit failure' using errcode='23514'; end if;
 return new;
end $f$;
create trigger ci_fail_salary_setting before insert on public.audit_logs for each row execute function pg_temp.fail_ci_salary_setting();
set local role authenticated;
select set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000001',true);
do $$ begin
 begin perform public.correct_salary_entry_atomic('e2200000-0000-4000-8000-000000000001',2000,null,null,false,'CI failure',(select updated_at from public.salary_entries where id='e2200000-0000-4000-8000-000000000001')); raise exception 'late correction failure ignored'; exception when check_violation then null; end;
 if (select amount from public.salary_entries where id='e2200000-0000-4000-8000-000000000001')<>1000 then raise exception 'salary correction rollback failed'; end if;
 begin perform public.upsert_employee_pay_setting_atomic('b2200000-0000-4000-8000-000000000002','monthly',10000,'2026-12-01',null); raise exception 'late setting failure ignored'; exception when check_violation then null; end;
 if not exists(select 1 from public.employee_pay_settings where user_id='b2200000-0000-4000-8000-000000000002' and pay_type='daily' and base_amount=2000) or not exists(select 1 from public.profiles where id='b2200000-0000-4000-8000-000000000002' and pay_type='daily') then raise exception 'pay setting rollback failed'; end if;
end $$;
reset role;
drop trigger ci_fail_salary_correction on public.salary_entry_corrections;
drop trigger ci_fail_salary_setting on public.audit_logs;
set local role authenticated;
select set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000001',true);
do $$ declare v_time timestamptz; begin
 select updated_at into v_time from public.salary_entries where id='e2200000-0000-4000-8000-000000000001';
 perform public.correct_salary_entry_atomic('e2200000-0000-4000-8000-000000000001',2000,null,null,false,'CI success',v_time);
 begin perform public.correct_salary_entry_atomic('e2200000-0000-4000-8000-000000000001',3000,null,null,false,'CI stale',v_time); raise exception 'stale correction accepted'; exception when raise_exception then if sqlerrm not like '%薪資項目已變更%' then raise; end if; end;
 if (select count(*) from public.salary_entry_corrections where salary_entry_id='e2200000-0000-4000-8000-000000000001')<>1 then raise exception 'correction history count mismatch'; end if;
 if (select count(*) from public.audit_logs where action='salary.entry.correct' and target_id='e2200000-0000-4000-8000-000000000001')<>1 then raise exception 'correction audit count mismatch'; end if;
end $$;
reset role;
rollback;
