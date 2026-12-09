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

-- Salary deletion preserves separately recorded payment and immutable snapshots,
-- and suppresses automatic regeneration only for deliberately deleted dates.
set local role authenticated;
select set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000001',true);
insert into public.salary_entries(id,organization_id,user_id,user_name,period_year,period_month,entry_date,category,amount,title,status,created_by,source,attendance_date,day_fraction)
values('e2200000-0000-4000-8000-000000000002',public.current_user_org_id(),'b2200000-0000-4000-8000-000000000002','CI staff',2026,12,'2026-12-02','base',2000,'CI daily wage','confirmed',auth.uid(),'attendance_daily','2026-12-02',1);
insert into public.salary_payments(id,organization_id,employee_id,employee_name,settlement_year,settlement_month,amount,paid_on,created_by)
values('e2200000-0000-4000-8000-000000000003',public.current_user_org_id(),'b2200000-0000-4000-8000-000000000002','CI staff',2026,12,2000,'2026-12-03',auth.uid());
do $salary_delete$
declare eid uuid:='e2200000-0000-4000-8000-000000000001'; daily uuid:='e2200000-0000-4000-8000-000000000002'; pid uuid:='e2200000-0000-4000-8000-000000000003'; sid uuid; cid uuid; p jsonb; snap jsonb;
begin
 sid:=(public.confirm_salary_statement('b2200000-0000-4000-8000-000000000002',2026,12)).id;
 perform public.release_salary_statement(sid);
 select to_jsonb(s) into snap from public.salary_statements s where id=sid;
 select id into strict cid from public.salary_entry_corrections where salary_entry_id=eid;
 p:=public.get_salary_delete_preview('entry',eid);
 if p->>'correctionCount' is distinct from '1' or p->>'statementCount' is distinct from '1' then raise exception 'salary scope mismatch: %',p; end if;
 perform set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000002',true);
 begin perform public.delete_salary_confirmed('entry',eid,p); raise exception 'staff deleted salary'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000001',true);
 begin perform public.delete_salary_confirmed('entry',eid,p||'{"revision":"stale"}'); raise exception 'stale salary preview accepted'; exception when raise_exception then if sqlerrm not like '%重新確認%' then raise; end if; end;
 perform public.delete_salary_confirmed('correction',cid,public.get_salary_delete_preview('correction',cid));
 if (select amount from public.salary_entries where id=eid)<>2000 or exists(select 1 from public.salary_entry_corrections where id=cid) then raise exception 'correction deletion changed amount'; end if;
 perform public.correct_salary_entry_atomic(eid,2500,null,null,false,'CI related correction',(select updated_at from public.salary_entries where id=eid));
 perform public.delete_salary_confirmed('entry',eid,public.get_salary_delete_preview('entry',eid));
 if exists(select 1 from public.salary_entries where id=eid) or exists(select 1 from public.salary_entry_corrections where salary_entry_id=eid)
 or not exists(select 1 from public.salary_payments where id=pid) or (select to_jsonb(s) from public.salary_statements s where id=sid) is distinct from snap then raise exception 'entry deletion scope wrong'; end if;
 perform public.delete_salary_confirmed('entry',daily,public.get_salary_delete_preview('entry',daily));
 if public.list_deleted_daily_wage_dates('b2200000-0000-4000-8000-000000000002',2026,12) is distinct from '["2026-12-02"]'::jsonb then raise exception 'deleted daily date missing'; end if;
 begin
  insert into public.salary_entries(organization_id,user_id,user_name,period_year,period_month,entry_date,category,amount,title,status,created_by,source,attendance_date,day_fraction)
  values(public.current_user_org_id(),'b2200000-0000-4000-8000-000000000002','CI staff',2026,12,'2026-12-02','base',2000,'CI regenerate','pending',auth.uid(),'attendance_daily','2026-12-02',1);
  raise exception 'deleted daily wage regenerated';
 exception when unique_violation then if sqlerrm not like '%deleted_daily_wage_dates_pkey%' then raise; end if; end;
 insert into public.salary_entries(organization_id,user_id,user_name,period_year,period_month,entry_date,category,amount,title,status,created_by,source,attendance_date,day_fraction)
 values(public.current_user_org_id(),'b2200000-0000-4000-8000-000000000002','CI staff',2026,12,'2026-12-04','base',2000,'CI unaffected date','pending',auth.uid(),'attendance_daily','2026-12-04',1);
 perform public.delete_salary_confirmed('payment',pid,public.get_salary_delete_preview('payment',pid));
 if exists(select 1 from public.salary_payments where id=pid) or (select to_jsonb(s) from public.salary_statements s where id=sid) is distinct from snap then raise exception 'payment deletion changed snapshot'; end if;
 perform public.delete_salary_confirmed('statement',sid,public.get_salary_delete_preview('statement',sid));
 if exists(select 1 from public.salary_statements where id=sid) or not exists(select 1 from public.salary_entries where attendance_date='2026-12-04' and source='attendance_daily') then raise exception 'statement deletion scope wrong'; end if;
 begin perform public.delete_salary_confirmed('statement',sid,'{}'); raise exception 'duplicate deletion accepted'; exception when insufficient_privilege then null; end;
 if (select count(*) from public.audit_logs where organization_id=public.current_user_org_id() and action in ('salary.entry.delete','salary.payment.delete','salary.statement.delete','salary.correction.delete'))<>5 then raise exception 'salary delete audit mismatch'; end if;
end $salary_delete$;
reset role;

-- Independent pay-setting deletion uses remaining latest setting; salary stays.
set local role authenticated;
select set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000001',true);
do $setting_delete$
declare uid uuid:='b2200000-0000-4000-8000-000000000002'; old_id uuid; latest_id uuid; p jsonb;
begin
 select id into strict old_id from public.employee_pay_settings where user_id=uid and effective_from='2026-12-01';
 latest_id:=(public.upsert_employee_pay_setting_atomic(uid,'monthly',30000,'2026-12-02',null)).id;
 p:=public.get_salary_delete_preview('setting',latest_id);
 perform set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000002',true);
 begin perform public.delete_salary_confirmed('setting',latest_id,p); raise exception 'worker setting deletion accepted'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b2200000-0000-4000-8000-000000000001',true);
 perform public.delete_salary_confirmed('setting',latest_id,p);
 if exists(select 1 from public.employee_pay_settings where id=latest_id)
 or not exists(select 1 from public.employee_pay_settings where id=old_id and base_amount=2000)
 or not exists(select 1 from public.profiles where id=uid and pay_type='daily')
 then raise exception 'remaining setting not restored'; end if;
 perform public.delete_salary_confirmed('setting',old_id,public.get_salary_delete_preview('setting',old_id));
 if exists(select 1 from public.employee_pay_settings where user_id=uid)
 or not exists(select 1 from public.salary_entries where user_id=uid and attendance_date='2026-12-04' and amount=2000)
 then raise exception 'setting deletion altered salary or failed'; end if;
end $setting_delete$;
reset role;
rollback;
